export class ApiError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code || "server";
  }
}

export function canonicalToken(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function formatToken(value) {
  const token = canonicalToken(value);
  return token.replace(/(.{4})(?=.)/g, "$1-");
}

function endpoint() {
  const configured = String(window.LEWENSBOEK_API || "").replace(/\/$/, "");
  const host = typeof location === "undefined" ? "" : location.hostname;
  if (host === "localhost" || host === "127.0.0.1") return "";
  return configured;
}

export function isLocal() {
  return !endpoint();
}

export async function post(token, body, attempt = 0) {
  const url = endpoint() || "/api";
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ ...body, token }),
      redirect: "follow",
    });
  } catch (error) {
    if (attempt < 2 && isRetryable(body.action)) {
      await wait(400 * (attempt + 1));
      return post(token, body, attempt + 1);
    }
    throw new ApiError("offline", error.message);
  }
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text.replace(/^\)]\}'\s*/, ""));
  } catch {
    throw new ApiError("badresponse", text.slice(0, 180));
  }
  if (!json.ok) throw new ApiError(json.error || "server", json.message || "");
  return json;
}

function isRetryable(action) {
  return action === "uploadChunk" || action === "mediaChunk" || action === "mediaInfo";
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function bytesToBase64(bytes) {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(value || "");
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

const CHUNK = 480 * 1024;

export async function uploadBlob(token, { blob, mime, questionId, kind, onProgress }) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const totalChunks = Math.max(1, Math.ceil(bytes.length / CHUNK));
  const started = await post(token, {
    action: "uploadStart",
    questionId,
    kind,
    mime: mime || blob.type || "application/octet-stream",
    totalChunks,
    bytes: bytes.length,
  });
  for (let index = 0; index < totalChunks; index += 1) {
    const slice = bytes.subarray(index * CHUNK, Math.min(bytes.length, (index + 1) * CHUNK));
    await post(token, { action: "uploadChunk", uploadId: started.uploadId, index, data: bytesToBase64(slice) });
    if (onProgress) onProgress(index + 1, totalChunks);
  }
  return post(token, { action: "uploadFinish", uploadId: started.uploadId });
}

export async function fetchMedia(token, fileId, onProgress) {
  if (isLocal()) {
    const response = await fetch(`/api/media?id=${encodeURIComponent(fileId)}&token=${encodeURIComponent(token)}`);
    if (!response.ok) throw new ApiError("media");
    return response.blob();
  }
  const info = await post(token, { action: "mediaInfo", fileId });
  const size = 360 * 1024;
  const parts = [];
  for (let offset = 0; offset < info.total; offset += size) {
    const length = Math.min(size, info.total - offset);
    const chunk = await post(token, { action: "mediaChunk", fileId, offset, length });
    parts.push(base64ToBytes(chunk.data));
    if (onProgress) onProgress(Math.min(info.total, offset + length), info.total);
  }
  return new Blob(parts, { type: info.mime || "application/octet-stream" });
}

export function appLink(token) {
  const url = new URL(location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("t", formatToken(token));
  return url.toString();
}

export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function formatDate(iso, lang) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const locale = lang === "af" ? "af-ZA" : "en-ZA";
  try {
    return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" }).format(date);
  } catch {
    return date.toLocaleDateString();
  }
}

export function greetingKey() {
  const hour = new Date().getHours();
  if (hour < 12) return "goodMorning";
  if (hour < 18) return "goodAfternoon";
  return "goodEvening";
}
