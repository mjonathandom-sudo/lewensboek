export function preferredMime() {
  if (typeof MediaRecorder === "undefined") return "";
  const types = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return types.find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

export function canRecord() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && typeof MediaRecorder !== "undefined" && preferredMime());
}

export function micErrorKey(error) {
  if (!window.isSecureContext) return "micInsecure";
  const name = error && (error.name || error.code);
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") return "micBlocked";
  if (name === "NotFoundError" || name === "NotSupportedError") return "micMissing";
  if (!canRecord()) return "micMissing";
  return "micNeeded";
}

export async function startRecording(onTick) {
  if (!window.isSecureContext) {
    const error = new Error("insecure");
    error.name = "SecurityError";
    throw error;
  }
  const mime = preferredMime();
  if (!mime) {
    const error = new Error("unsupported");
    error.name = "NotSupportedError";
    throw error;
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    video: false,
  });
  const recorder = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 24000 });
  const chunks = [];
  recorder.addEventListener("dataavailable", (event) => {
    if (event.data && event.data.size) chunks.push(event.data);
  });
  const started = Date.now();
  let timer = 0;
  let wakeLock = null;
  if (navigator.wakeLock?.request) {
    try { wakeLock = await navigator.wakeLock.request("screen"); } catch { wakeLock = null; }
  }
  recorder.start(1000);
  if (onTick) {
    onTick(0);
    timer = window.setInterval(() => onTick((Date.now() - started) / 1000), 250);
  }
  return {
    async stop() {
      window.clearInterval(timer);
      const blob = await new Promise((resolve) => {
        recorder.addEventListener("stop", () => resolve(new Blob(chunks, { type: mime })), { once: true });
        if (recorder.state !== "inactive") recorder.stop();
        else resolve(new Blob(chunks, { type: mime }));
      });
      stream.getTracks().forEach((track) => track.stop());
      try { await wakeLock?.release(); } catch { /* already released */ }
      return { blob, mime, seconds: (Date.now() - started) / 1000 };
    },
  };
}
