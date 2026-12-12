import { el, clear, svgIcon, brandMark, field, progressBlock } from "./dom.js";
import { t, pickLang } from "./i18n.js";
import * as api from "./api.js";
import { startRecording, micErrorKey } from "./recorder.js";
import * as outbox from "./outbox.js";
import { compressImage } from "./images.js";

const root = document.getElementById("app");
const toastNode = document.getElementById("toast");

const state = {
  lang: localStorage.getItem("lewensboek.lang") || "af",
  big: localStorage.getItem("lewensboek.big") === "1",
  token: localStorage.getItem("lewensboek.token") || "",
  role: null,
  data: null,
  recording: false,
  pending: 0,
  bootError: false,
  authError: false,
  urls: [],
  notice: null,
  installPrompt: null,
  updateReady: false,
  created: null,
};

const tr = (key, vars) => t(state.lang, key, vars);
const textOf = (bag) => pickLang(state.lang, bag);

function applyChrome() {
  document.documentElement.lang = state.lang === "af" ? "af" : "en";
  document.documentElement.dataset.size = state.big ? "large" : "normal";
  document.title = tr("appName");
}

function captureToken() {
  const url = new URL(location.href);
  const token = url.searchParams.get("t");
  if (!token) return;
  state.token = token.trim();
  localStorage.setItem("lewensboek.token", state.token);
  url.searchParams.delete("t");
  history.replaceState(null, "", url.pathname + url.search + url.hash);
}

function parseRoute() {
  const raw = (location.hash || "#/today").slice(1);
  const [path, query] = raw.split("?");
  return { path: path || "/today", params: new URLSearchParams(query || "") };
}

function navigate(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

function revokeUrls() {
  for (const url of state.urls) URL.revokeObjectURL(url);
  state.urls = [];
}

let toastTimer = 0;
function toast(message, sticky = false) {
  toastNode.textContent = message || "";
  toastNode.hidden = !message;
  clearTimeout(toastTimer);
  if (message && !sticky) toastTimer = setTimeout(() => { toastNode.hidden = true; }, 4600);
}

function messageFor(error) {
  if (!error) return tr("connectionError");
  if (error.code === "quota") return tr("quota");
  if (error.code === "auth") return tr("badCode");
  if (error.code === "empty") return tr("needSomething");
  if (error.code === "email") return tr("badEmail");
  if (error.code === "offline" || error.code === "badresponse") return tr("connectionError");
  return tr("connectionError");
}

function person() {
  return state.data?.storyteller || null;
}
function questions() {
  return state.data?.questions || [];
}
function answers() {
  return state.data?.answers || [];
}
function findQuestion(id) {
  return questions().find((question) => question.id === id) || null;
}
function findAnswer(id) {
  return answers().find((answer) => answer.questionId === id) || null;
}

function applyMutation(json) {
  if (!state.data) state.data = {};
  if (json.storyteller) state.data.storyteller = json.storyteller;
  if (json.chapters) state.data.chapters = json.chapters;
  if (json.questions) state.data.questions = json.questions;
  if (json.answers) state.data.answers = json.answers;
  if (json.answer) {
    const list = answers();
    const index = list.findIndex((answer) => answer.questionId === json.answer.questionId);
    if (index >= 0) list[index] = json.answer;
    else list.push(json.answer);
    state.data.answers = list;
  }
  if (json.removed) {
    state.data.answers = answers().filter((answer) => answer.questionId !== json.removed);
  }
  if (json.progress) state.data.progress = json.progress;
  if ("todayQuestionId" in json) state.data.todayQuestionId = json.todayQuestionId;
  if (json.skippedIds) state.data.skippedIds = json.skippedIds;
}

function isInstalled() {
  return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
}

function showInstallHint() {
  return state.role === "storyteller" && !isInstalled() && localStorage.getItem("lewensboek.installHide") !== "1";
}

function installBanner() {
  return el("div", { class: "banner install-banner" }, [
    el("p", { text: tr("installBanner") }),
    el("div", { class: "banner-actions" }, [
      el("button", { class: "btn primary slim", type: "button", text: tr("installBtn"), onClick: async () => {
        if (state.installPrompt) {
          state.installPrompt.prompt();
          const choice = await state.installPrompt.userChoice;
          state.installPrompt = null;
          if (choice && choice.outcome === "accepted") localStorage.setItem("lewensboek.installHide", "1");
          render();
          return;
        }
        navigate("#/settings");
      } }),
      el("button", { class: "text-btn", type: "button", text: tr("installLater"), onClick: () => {
        localStorage.setItem("lewensboek.installHide", "1");
        render();
      } }),
    ]),
  ]);
}

function shell(main, { active, back, install = true } = {}) {
  const frame = el("div", { class: "frame" });
  frame.append(header(back));
  if (state.updateReady) {
    frame.append(el("button", { class: "banner", type: "button", text: tr("update"), onClick: () => state.updateSW?.postMessage({ type: "skip" }) }));
  }
  if (state.pending > 0) {
    const label = state.pending === 1 ? tr("pendingOne") : tr("pendingMany", { n: state.pending });
    frame.append(el("button", { class: "banner", type: "button", text: label, onClick: () => flushOutbox().then(render) }));
  }
  if (!navigator.onLine) frame.append(el("p", { class: "banner warn", text: tr("offline") }));
  if (install && showInstallHint()) frame.append(installBanner());
  frame.append(main);
  if (state.role) frame.append(nav(active));
  clear(root).append(frame);
}

function header(back) {
  const subtitle = person()?.name || (state.role === "admin" ? tr("people") : tr("tagline"));
  const bar = el("header", { class: "top" });
  const side = el("div", { class: "top-side" });
  if (back) {
    side.append(el("button", { class: "back", type: "button", "aria-label": tr("back"), onClick: () => navigate(back) }, [svgIcon("back"), el("span", { text: tr("back") })]));
  }
  side.append(el("div", { class: "brand" }, [
    brandMark(),
    el("div", {}, [el("strong", { text: tr("appName") }), el("small", { text: subtitle })]),
  ]));
  bar.append(side);
  bar.append(el("button", {
    class: "lang",
    type: "button",
    text: state.lang === "af" ? "EN" : "AF",
    "aria-label": tr("language"),
    onClick: () => switchLang(state.lang === "af" ? "en" : "af"),
  }));
  return bar;
}

function nav(active) {
  const items = state.role === "admin"
    ? [
        ["#/admin", "people", "people", tr("people")],
        ["#/admin/new", "add", "plus", tr("addPerson")],
      ]
    : [
        ["#/today", "today", "home", tr("today")],
        ["#/book", "book", "book", tr("book")],
        ["#/settings", "more", "more", tr("more")],
      ];
  return el("nav", { class: "nav", "aria-label": tr("appName") }, items.map(([href, id, icon, label]) => (
    el("a", { href, class: id === active ? "nav-link active" : "nav-link", "aria-current": id === active ? "page" : null }, [
      svgIcon(icon),
      el("span", { text: label }),
    ])
  )));
}

function switchLang(lang) {
  state.lang = lang;
  localStorage.setItem("lewensboek.lang", lang);
  applyChrome();
  if (state.role === "storyteller") {
    api.post(state.token, { action: "settings", lang }).then(applyMutation).catch(() => {}).finally(render);
    return;
  }
  render();
}

async function flushOutbox() {
  if (state.role !== "storyteller" || !person()) return;
  let rows = [];
  try { rows = await outbox.list(); } catch { return; }
  rows = rows.filter((row) => row.owner === person().id);
  state.pending = rows.length;
  for (const row of rows) {
    try {
      const uploaded = await api.uploadBlob(state.token, {
        blob: row.blob,
        mime: row.mime,
        questionId: row.questionId,
        kind: "audio",
      });
      const saved = await api.post(state.token, {
        action: "attachMedia",
        questionId: row.questionId,
        fileId: uploaded.fileId,
        kind: "audio",
        seconds: row.seconds,
      });
      applyMutation(saved);
      await outbox.remove(row.id);
    } catch {
      break;
    }
  }
  try {
    const left = await outbox.list();
    state.pending = left.filter((row) => row.owner === person().id).length;
  } catch { /* keep the last count */ }
}

function render() {
  if (state.recording) return;
  window.speechSynthesis?.cancel();
  revokeUrls();
  applyChrome();
  if (state.bootError && state.token) return renderBootError();
  if (!state.token || !state.data) return renderEnter();
  const route = parseRoute();
  if (state.role === "admin") {
    if (route.path === "/admin/new") return renderAdminNew();
    if (route.path === "/admin/person") return renderAdminPerson(route.params.get("id"));
    return renderAdmin();
  }
  if (route.path === "/book") return renderBook();
  if (route.path === "/chapter") return renderChapter(route.params.get("id"));
  if (route.path === "/settings") return renderSettings();
  if (route.path === "/q") return renderAnswer(route.params.get("id"), { mode: "book" });
  return renderToday();
}

function renderEnter() {
  const input = el("input", {
    class: "text-input",
    autocapitalize: "characters",
    autocomplete: "off",
    spellcheck: "false",
    "aria-label": tr("code"),
  });
  const form = el("form", { class: "stack", onSubmit: (event) => {
    event.preventDefault();
    const value = input.value.trim();
    if (!value) return;
    state.token = value;
    state.authError = false;
    localStorage.setItem("lewensboek.token", value);
    boot();
  } }, [
    field(tr("code"), input),
    el("button", { class: "btn primary", type: "submit", text: tr("open") }),
  ]);
  const main = el("main", { class: "main enter" }, [
    el("p", { class: "eyebrow", text: tr("appName") }),
    el("h1", { class: "display", text: tr("welcome") }),
    el("p", { class: "lede", text: tr("tagline") }),
    el("p", { class: "help", text: tr("enterHelp") }),
    state.authError ? el("p", { class: "alert", role: "alert", text: tr("badCode") }) : null,
    form,
  ]);
  shell(main);
  input.focus();
}

function renderBootError() {
  const main = el("main", { class: "main" }, [
    el("h1", { class: "display", text: tr("connectionError") }),
    el("button", { class: "btn primary", type: "button", text: tr("retry"), onClick: () => boot() }),
  ]);
  shell(main);
}

function renderToday() {
  const id = state.data.todayQuestionId;
  if (!id) return renderResting();
  if (state.notice?.kind === "saved") return renderThanks();
  renderAnswer(id, { mode: "today" });
}

function renderResting() {
  const skipped = state.data.skippedIds || [];
  const main = el("main", { class: "main stack" }, [
    el("p", { class: "eyebrow", text: `${tr(api.greetingKey())}, ${person().name}` }),
    progressBlock(tr("wholeBook"), state.data.progress.answered, state.data.progress.total),
    el("h1", { class: "display", text: skipped.length ? tr("onlyLater") : tr("allDone") }),
    skipped.length ? el("a", { class: "btn primary", href: "#/book", text: tr("lookAside") }) : el("a", { class: "btn primary", href: "#/book", text: tr("book") }),
  ]);
  shell(main, { active: "today" });
}

function renderThanks() {
  state.notice = null;
  const main = el("main", { class: "main stack" }, [
    el("p", { class: "eyebrow", text: person().name }),
    el("h1", { class: "display", text: tr("thanks") }),
    progressBlock(tr("wholeBook"), state.data.progress.answered, state.data.progress.total),
    el("button", { class: "btn primary", type: "button", text: tr("doneToday"), onClick: () => renderResting() }),
    state.data.todayQuestionId
      ? el("button", { class: "btn ghost", type: "button", text: tr("another"), onClick: () => render() })
      : null,
  ]);
  shell(main, { active: "today" });
}

function renderAnswer(questionId, { mode }) {
  const question = findQuestion(questionId);
  if (!question) {
    navigate(mode === "today" ? "#/today" : "#/book");
    return;
  }
  const saved = findAnswer(questionId);
  const chapter = (state.data.chapters || []).find((item) => item.id === question.chapterId);
  const back = mode === "today" ? null : `#/chapter?id=${question.chapterId}`;
  let recorder = null;
  let localUrl = "";
  let uploadTask = Promise.resolve(saved?.audioIds?.at(-1) ? { fileId: saved.audioIds.at(-1) } : null);
  let userEdited = false;
  let suggested = "";

  const timer = el("p", { class: "timer", hidden: true, text: "0:00" });
  const hint = el("p", { class: "help", text: tr("speakHint") });
  const status = el("p", { class: "status", hidden: true, "aria-live": "polite" });
  const recordBtn = el("button", { class: "record-btn", type: "button" }, [svgIcon("mic"), el("span", { text: tr("record") })]);
  const textArea = el("textarea", {
    class: "story",
    lang: state.lang === "af" ? "af" : "en",
    rows: "7",
    placeholder: tr("storyPlaceholder"),
  });
  textArea.value = saved?.transcript || "";
  const editor = el("div", { class: "stack editor", hidden: !saved }, [
    el("label", { class: "field" }, [el("span", { class: "field-label", text: tr("yourStory") }), textArea]),
    el("p", { class: "help", text: tr("editHint") }),
  ]);
  const audioBox = el("div", { class: "audio-box" });
  const photoBox = el("div", { class: "photo-row" });
  const useBtn = el("button", { class: "btn ghost", type: "button", hidden: true, text: tr("useTranscript") });
  const retryBtn = el("button", { class: "btn ghost", type: "button", hidden: true, text: tr("tryTranscript") });
  const saveBtn = el("button", { class: "btn primary", type: "button", text: tr("putInBook") });
  const photoInput = el("input", { type: "file", accept: "image/*", hidden: true });

  function showEditor() {
    editor.hidden = false;
  }

  const retrySaveBtn = el("button", { class: "btn primary", type: "button", hidden: true, text: tr("retrySave") });
  let lastTake = null;
  let takeId = "";
  let queued = false;

  function setStatus(message, tone) {
    status.hidden = !message;
    status.textContent = message || "";
    status.className = tone ? `status ${tone}` : "status";
  }

  async function storeTake(result) {
    lastTake = result;
    retrySaveBtn.hidden = true;
    setStatus(tr("savingVoice"), "wait");
    if (!takeId) takeId = `${questionId}-${Date.now()}`;
    try {
      await outbox.put({ id: takeId, owner: person().id, questionId, blob: result.blob, mime: result.mime, seconds: result.seconds });
      if (!queued) {
        state.pending += 1;
        queued = true;
      }
    } catch { /* the upload below is still the main path */ }
    uploadTask = (async () => {
      const uploaded = await api.uploadBlob(state.token, {
        blob: result.blob,
        mime: result.mime,
        questionId,
        kind: "audio",
        onProgress: (done, total) => setStatus(`${tr("savingVoice")} ${done}/${total}`, "wait"),
      });
      const attached = await api.post(state.token, {
        action: "attachMedia",
        questionId,
        fileId: uploaded.fileId,
        kind: "audio",
        seconds: result.seconds,
      });
      applyMutation(attached);
      try {
        await outbox.remove(takeId);
        if (queued) state.pending = Math.max(0, state.pending - 1);
        queued = false;
        takeId = "";
      } catch { /* already gone */ }
      setStatus(tr("voiceSafe"), "ok");
      transcribe();
      return uploaded;
    })();
    uploadTask.catch(() => {
      setStatus(tr("uploadFailed"), "bad");
      retrySaveBtn.hidden = false;
    });
  }
  retrySaveBtn.addEventListener("click", () => { if (lastTake) storeTake(lastTake); });

  async function ensureAudio(fileId) {
    if (!fileId) return;
    const label = el("p", { class: "status wait", text: tr("loadingAudio") });
    audioBox.replaceChildren(label);
    try {
      const blob = await api.fetchMedia(state.token, fileId, (got, total) => {
        const pct = total ? Math.min(100, Math.round((got / total) * 100)) : 0;
        if (pct) label.textContent = `${tr("loadingAudio")} ${pct}%`;
      });
      const url = URL.createObjectURL(blob);
      state.urls.push(url);
      const audio = el("audio", { controls: true, preload: "metadata", src: url });
      audioBox.replaceChildren(audio);
    } catch {
      audioBox.replaceChildren(el("p", { class: "alert", text: tr("audioFailed") }));
    }
  }

  function showLocalAudio(blob) {
    if (localUrl) URL.revokeObjectURL(localUrl);
    localUrl = URL.createObjectURL(blob);
    state.urls.push(localUrl);
    audioBox.replaceChildren(el("audio", { controls: true, preload: "auto", src: localUrl }));
  }

  function renderPhotos(ids) {
    photoBox.replaceChildren();
    for (const id of ids || []) {
      const fig = el("figure", { class: "photo" });
      const img = el("img", { alt: "" });
      fig.append(img, el("button", { class: "text-btn", type: "button", text: tr("removePhoto"), onClick: async () => {
        const json = await api.post(state.token, { action: "removePhoto", questionId, fileId: id });
        applyMutation(json);
        renderPhotos(findAnswer(questionId)?.photoIds || []);
      } }));
      photoBox.append(fig);
      api.fetchMedia(state.token, id).then((blob) => {
        const url = URL.createObjectURL(blob);
        state.urls.push(url);
        img.src = url;
      }).catch(() => { img.alt = tr("photos"); });
    }
  }

  textArea.addEventListener("input", () => { userEdited = true; useBtn.hidden = !suggested; });
  useBtn.addEventListener("click", () => {
    textArea.value = suggested;
    userEdited = false;
    useBtn.hidden = true;
    showEditor();
  });

  recordBtn.addEventListener("click", async () => {
    if (!recorder) {
      try {
        window.speechSynthesis?.cancel();
        if (navigator.vibrate) navigator.vibrate(20);
        recorder = await startRecording((seconds) => {
          timer.textContent = api.formatDuration(seconds);
          hint.textContent = seconds > 20 * 60 ? tr("longHint") : tr("speakHint");
        });
        state.recording = true;
        recordBtn.querySelector("span").textContent = tr("stop");
        recordBtn.classList.add("live");
        recordBtn.setAttribute("aria-pressed", "true");
        timer.hidden = false;
        retrySaveBtn.hidden = true;
        setStatus(tr("recordingNow"), "live");
        document.querySelector(".nav")?.setAttribute("hidden", "");
      } catch (error) {
        toast(tr(micErrorKey(error)), true);
      }
      return;
    }
    const result = await recorder.stop();
    recorder = null;
    state.recording = false;
    recordBtn.querySelector("span").textContent = tr("recordAgain");
    recordBtn.classList.remove("live");
    recordBtn.setAttribute("aria-pressed", "false");
    document.querySelector(".nav")?.removeAttribute("hidden");
    if (navigator.vibrate) navigator.vibrate(30);
    if (result.seconds < 1) {
      setStatus("");
      toast(tr("tooShort"));
      return;
    }
    showLocalAudio(result.blob);
    timer.hidden = true;
    recordBtn.classList.add("compact");
    showEditor();
    requestAnimationFrame(() => editor.scrollIntoView({ block: "start" }));
    storeTake(result);
  });

  async function transcribe() {
    retryBtn.hidden = false;
    setStatus(tr("writingWords"), "wait");
    try {
      const json = await api.post(state.token, { action: "transcribe", questionId });
      applyMutation(json);
      suggested = json.transcript || "";
      if (suggested && !userEdited && !textArea.value.trim()) {
        textArea.value = suggested;
        useBtn.hidden = true;
      } else if (suggested && textArea.value.trim() && textArea.value.trim() !== suggested) {
        useBtn.hidden = false;
      }
      setStatus(tr("voiceSafe"), "ok");
    } catch (error) {
      setStatus(error.code === "quota" ? tr("quota") : tr("transcriptFailed"), "bad");
    }
  }
  retryBtn.addEventListener("click", () => transcribe());

  photoInput.addEventListener("change", async () => {
    const file = photoInput.files?.[0];
    photoInput.value = "";
    if (!file) return;
    try {
      setStatus(tr("working"));
      const blob = await compressImage(file);
      const uploaded = await api.uploadBlob(state.token, { blob, mime: "image/jpeg", questionId, kind: "photo" });
      const attached = await api.post(state.token, { action: "attachMedia", questionId, fileId: uploaded.fileId, kind: "photo" });
      applyMutation(attached);
      renderPhotos(findAnswer(questionId)?.photoIds || []);
      showEditor();
      setStatus(tr("photoAdded"));
    } catch (error) {
      toast(messageFor(error), true);
    }
  });

  saveBtn.addEventListener("click", async () => {
    saveBtn.disabled = true;
    try {
      await uploadTask.catch(() => {});
      const json = await api.post(state.token, { action: "saveAnswer", questionId, transcript: textArea.value });
      applyMutation(json);
      if (mode === "today") {
        state.notice = { kind: "saved" };
        render();
      } else {
        toast(tr("thanks"));
        navigate(`#/chapter?id=${question.chapterId}`);
      }
    } catch (error) {
      saveBtn.disabled = false;
      toast(messageFor(error), true);
    }
  });

  const skipBtn = el("button", { class: "btn ghost", type: "button", text: tr("setAside"), onClick: async () => {
    const json = await api.post(state.token, { action: "skip", questionId });
    applyMutation(json);
    toast(tr("setAsideHint"));
    if (mode === "today") render();
    else navigate(`#/chapter?id=${question.chapterId}`);
  } });

  const told = !!(saved && (saved.status === "answered" || saved.audioIds?.length || saved.photoIds?.length || String(saved.transcript || "").trim()));
  if (told) {
    recordBtn.classList.add("compact");
    if (saved.audioIds?.length) recordBtn.querySelector("span").textContent = tr("recordAgain");
  }

  const tools = el("div", { class: "tool-row" }, [
    el("button", { class: "btn ghost", type: "button", text: tr("typeInstead"), onClick: () => { showEditor(); textArea.focus(); } }),
    el("button", { class: "btn ghost", type: "button", text: tr("addPhoto"), onClick: () => photoInput.click() }),
    saved?.status === "answered" ? null : skipBtn,
  ]);

  const main = el("main", { class: mode === "today" ? "main stack" : "main stack" }, [
    mode === "today" ? el("p", { class: "eyebrow", text: `${tr(api.greetingKey())}, ${person().name}` }) : null,
    mode === "today" ? progressBlock(tr("wholeBook"), state.data.progress.answered, state.data.progress.total) : null,
    el("p", { class: "chapter-kicker", text: chapter ? textOf(chapter.title) : "" }),
    mode === "today" ? el("p", { class: "eyebrow", text: tr("todayQuestion") }) : null,
    el("h1", { class: "question", lang: state.lang, text: textOf(question) }),
    saved?.status === "skipped" ? el("p", { class: "alert", text: tr("comingBack") }) : null,
    el("button", { class: "text-btn", type: "button", text: tr("readAloud"), onClick: () => speak(textOf(question)) }),
    ...(told ? [] : [timer, recordBtn, hint]),
    saved?.updatedAt ? el("p", { class: "meta", text: tr("answeredOn", { date: api.formatDate(saved.updatedAt, state.lang) }) }) : null,
    status,
    retrySaveBtn,
    audioBox,
    saved?.audioIds?.length > 1 ? el("p", { class: "meta", text: `${tr("olderAudio")}: ${saved.audioIds.length - 1}` }) : null,
    photoBox,
    photoInput,
    editor,
    useBtn,
    retryBtn,
    ...(told ? [timer, recordBtn, hint] : []),
    tools,
    el("div", { class: "stack" }, [
      saveBtn,
      mode === "today" ? el("a", { class: "text-btn center", href: "#/book", text: tr("chooseOther") }) : null,
      saved?.audioIds?.length ? el("button", { class: "text-btn center", type: "button", text: tr("unlink"), onClick: async () => {
        if (!confirm(tr("unlinkHelp"))) return;
        const json = await api.post(state.token, { action: "unlinkLatestAudio", questionId });
        applyMutation(json);
        toast(tr("unlinked"));
        render();
      } }) : null,
      saved?.status === "skipped" ? el("button", { class: "text-btn center", type: "button", text: tr("putBack"), onClick: async () => {
        const json = await api.post(state.token, { action: "unskip", questionId });
        applyMutation(json);
        render();
      } }) : null,
    ]),
  ]);

  shell(main, { active: mode === "today" ? "today" : "book", back, install: false });
  if (saved?.audioIds?.length) ensureAudio(saved.audioIds.at(-1));
  renderPhotos(saved?.photoIds || []);
  if (saved?.transcriptOriginal && saved.transcriptOriginal !== saved.transcript) {
    suggested = saved.transcriptOriginal;
  }
}

function speak(text) {
  if (!window.speechSynthesis) return;
  if (speechSynthesis.speaking) {
    speechSynthesis.cancel();
    return;
  }
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = state.lang === "af" ? "af-ZA" : "en-ZA";
  utterance.rate = 0.92;
  speechSynthesis.speak(utterance);
}

function renderBook() {
  const skipped = state.data.skippedIds || [];
  const cards = (state.data.chapters || []).filter((chapter) => chapter.enabled).map((chapter) => {
    const prog = state.data.progress.chapters.find((row) => row.id === chapter.id) || { answered: 0, total: 0 };
    return el("a", { class: "chapter-card", href: `#/chapter?id=${chapter.id}` }, [
      chapter.optional ? el("span", { class: "pill", text: tr("extra") }) : null,
      el("h2", { text: textOf(chapter.title) }),
      el("p", { class: "help", text: textOf(chapter.blurb) }),
      progressBlock(tr("told"), prog.answered, prog.total),
    ]);
  });
  const later = skipped.length
    ? el("section", { class: "stack card" }, [
        el("h2", { text: tr("laterTitle") }),
        ...skipped.map((id) => {
          const question = findQuestion(id);
          return el("a", { class: "q-link", href: `#/q?id=${id}` }, [el("span", { class: "pill warn", text: tr("aside") }), el("span", { text: question ? textOf(question) : id })]);
        }),
      ])
    : null;
  const main = el("main", { class: "main stack" }, [
    el("h1", { class: "display", text: tr("book") }),
    progressBlock(tr("wholeBook"), state.data.progress.answered, state.data.progress.total),
    later,
    ...cards,
  ]);
  shell(main, { active: "book" });
}

function renderChapter(id) {
  const chapter = (state.data.chapters || []).find((item) => item.id === id);
  if (!chapter) return navigate("#/book");
  const list = questions().filter((question) => question.chapterId === id).map((question) => {
    const answer = findAnswer(question.id);
    const label = answer?.status === "answered" ? tr("told") : answer?.status === "skipped" ? tr("aside") : tr("notYet");
    const kind = answer?.status === "answered" ? "ok" : answer?.status === "skipped" ? "warn" : "";
    return el("a", { class: "q-link", href: `#/q?id=${question.id}` }, [
      el("span", { class: `pill ${kind}`, text: label }),
      el("span", { text: textOf(question) }),
    ]);
  });
  const main = el("main", { class: "main stack" }, [
    el("p", { class: "chapter-kicker", text: tr("questionsInChapter") }),
    el("h1", { class: "display", text: textOf(chapter.title) }),
    el("p", { class: "help", text: textOf(chapter.blurb) }),
    list.length ? el("div", { class: "stack" }, list) : el("p", { text: tr("chapterEmpty") }),
  ]);
  shell(main, { active: "book", back: "#/book" });
}

function renderSettings() {
  const me = person();
  const email = el("input", { class: "text-input", type: "email", inputmode: "email", autocapitalize: "off", value: me.email || "" });
  const reminder = el("input", { type: "checkbox" });
  reminder.checked = !!me.reminder;
  const big = el("input", { type: "checkbox" });
  big.checked = state.big;
  const main = el("main", { class: "main stack" });
  main.append(
    el("h1", { class: "display", text: tr("settings") }),
    el("section", { class: "card stack" }, [
      el("h2", { text: tr("language") }),
      el("div", { class: "segment" }, [
        el("button", { type: "button", class: state.lang === "af" ? "on" : "", text: "Afrikaans", onClick: () => switchLang("af") }),
        el("button", { type: "button", class: state.lang === "en" ? "on" : "", text: "English", onClick: () => switchLang("en") }),
      ]),
    ]),
    el("section", { class: "card row-between" }, [
      el("div", {}, [el("h2", { text: tr("biggerText") })]),
      el("label", { class: "switch" }, [big, el("span")]),
    ]),
    el("section", { class: "card stack" }, [
      field(tr("email"), email),
      el("label", { class: "check" }, [reminder, el("span", { text: tr("dailyEmail") })]),
      el("p", { class: "help", text: tr("reminderHelp") }),
      el("button", { class: "btn primary", type: "button", text: tr("saveSettings"), onClick: () => saveSettings({ email: email.value.trim(), reminder: reminder.checked }) }),
    ]),
    el("section", { class: "card stack" }, [
      el("h2", { text: tr("optionalChapters") }),
      el("p", { class: "help", text: tr("optionalHelp") }),
      ...(state.data.chapters || []).filter((chapter) => chapter.optional).map((chapter) => {
        const box = el("input", { type: "checkbox" });
        box.checked = !!chapter.enabled;
        box.addEventListener("change", () => {
          const on = (state.data.chapters || []).filter((item) => item.optional && (item.id === chapter.id ? box.checked : item.enabled)).map((item) => item.id);
          saveSettings({ optionalChapters: on });
        });
        return el("label", { class: "check block" }, [
          box,
          el("span", {}, [el("strong", { text: textOf(chapter.title) }), el("small", { class: "help", text: textOf(chapter.blurb) })]),
        ]);
      }),
    ]),
    el("section", { class: "card stack" }, [
      el("h2", { text: tr("micTest") }),
      el("p", { class: "help", text: tr("micTestHint") }),
      el("button", { class: "btn ghost", type: "button", text: tr("micTest"), onClick: testMic }),
    ]),
    el("section", { class: "card stack" }, [
      el("h2", { text: tr("installTitle") }),
      el("p", { class: "help", text: tr("installHelp") }),
      state.installPrompt ? el("button", { class: "btn primary", type: "button", text: tr("installBtn"), onClick: async () => {
        state.installPrompt.prompt();
        await state.installPrompt.userChoice;
        state.installPrompt = null;
        render();
      } }) : null,
    ]),
    el("button", { class: "btn primary", type: "button", text: tr("exportBook"), onClick: () => downloadPdf() }),
    el("section", { class: "card stack" }, [
      el("h2", { text: tr("forgotPhone") }),
      el("p", { class: "help", text: tr("forgotHelp") }),
      el("button", { class: "btn ghost", type: "button", text: tr("signOutNow"), onClick: signOut }),
    ]),
  );
  big.addEventListener("change", () => {
    state.big = big.checked;
    localStorage.setItem("lewensboek.big", state.big ? "1" : "0");
    applyChrome();
  });
  reminder.addEventListener("change", () => saveSettings({ reminder: reminder.checked, email: email.value.trim() }));
  shell(main, { active: "more" });
}

async function saveSettings(patch) {
  const me = person();
  try {
    const json = await api.post(state.token, {
      action: "settings",
      lang: state.lang,
      email: patch.email != null ? patch.email : me.email,
      reminder: patch.reminder != null ? patch.reminder : me.reminder,
      optionalChapters: patch.optionalChapters || me.optionalChapters,
    });
    applyMutation(json);
    toast(tr("settingsSaved"));
    if (patch.optionalChapters) render();
  } catch (error) {
    toast(messageFor(error), true);
  }
}

async function testMic() {
  toast(tr("micTesting"), true);
  try {
    const recorder = await startRecording();
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const result = await recorder.stop();
    const url = URL.createObjectURL(result.blob);
    state.urls.push(url);
    const audio = new Audio(url);
    await audio.play();
    toast(tr("micTestOk"));
  } catch (error) {
    toast(tr(micErrorKey(error)), true);
  }
}

async function downloadPdf(storytellerId) {
  toast(tr("pdfWorking"), true);
  try {
    const made = await api.post(state.token, { action: "exportPdf", storytellerId });
    toast(tr("pdfDownload"), true);
    const blob = await api.fetchMedia(state.token, made.fileId);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = made.name || "Lewensboek.pdf";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    toast(tr("pdfReady"));
  } catch {
    toast(tr("pdfFailed"), true);
  }
}

function signOut() {
  state.token = "";
  state.data = null;
  state.role = null;
  localStorage.removeItem("lewensboek.token");
  history.replaceState(null, "", location.pathname);
  location.hash = "";
  render();
}

function renderAdmin() {
  const people = state.data.storytellers || [];
  const main = el("main", { class: "main stack" }, [
    el("h1", { class: "display", text: tr("people") }),
    el("p", { class: "help", text: tr("adminIntro") }),
    el("div", { class: "banner-actions" }, [
      el("button", { class: "btn primary slim", type: "button", text: tr("addPerson"), onClick: () => navigate("#/admin/new") }),
      el("button", { class: "btn ghost slim", type: "button", text: tr("sendMail"), onClick: sendMail }),
    ]),
    people.length ? null : el("p", { text: tr("peopleEmpty") }),
    ...people.map((item) => el("a", { class: "chapter-card", href: `#/admin/person?id=${encodeURIComponent(item.id)}` }, [
      el("h2", { text: item.name }),
      el("p", { class: "meta", text: item.email || "" }),
      progressBlock(tr("told"), item.progress.answered, item.progress.total),
    ])),
  ]);
  shell(main, { active: "people" });
}

async function sendMail() {
  if (!confirm(tr("sendMailConfirm"))) return;
  toast(tr("working"), true);
  try {
    const json = await api.post(state.token, { action: "runReminders", force: true });
    const n = json.sent || 0;
    toast(n ? (n === 1 ? tr("mailSent", { n }) : tr("mailSentMany", { n })) : tr("mailNone"));
  } catch (error) {
    toast(messageFor(error), true);
  }
}

function renderAdminNew() {
  if (state.created) {
    const link = api.appLink(state.created.token);
    const box = el("input", { class: "text-input", readonly: true, value: link });
    const main = el("main", { class: "main stack" }, [
      el("h1", { class: "display", text: state.created.name }),
      el("p", { class: "help", text: tr("linkHelp") }),
      field(tr("shareLink"), box),
      el("p", { class: "meta", text: api.formatToken(state.created.token) }),
      el("button", { class: "btn primary", type: "button", text: tr("copy"), onClick: () => copyText(link, box) }),
      el("a", { class: "btn ghost", href: `#/admin/person?id=${encodeURIComponent(state.created.id)}`, text: tr("openBook") }),
      el("button", { class: "btn ghost", type: "button", text: tr("addPerson"), onClick: () => { state.created = null; render(); } }),
    ]);
    shell(main, { active: "add", back: "#/admin" });
    return;
  }
  const name = el("input", { class: "text-input", autocomplete: "name", required: true });
  const email = el("input", { class: "text-input", type: "email", inputmode: "email", autocapitalize: "off" });
  const form = el("form", { class: "stack", onSubmit: async (event) => {
    event.preventDefault();
    if (!name.value.trim()) return toast(tr("requiredName"));
    if (email.value.trim() && !email.value.includes("@")) return toast(tr("badEmail"));
    try {
      const json = await api.post(state.token, { action: "adminAdd", name: name.value.trim(), email: email.value.trim() });
      state.created = json.storyteller;
      state.data = await api.post(state.token, { action: "bootstrap" });
      render();
    } catch (error) {
      toast(messageFor(error), true);
    }
  } }, [
    el("p", { class: "help", text: tr("newPersonHelp") }),
    field(tr("name"), name),
    field(tr("email"), email),
    el("p", { class: "help", text: tr("reminderHelp") }),
    el("button", { class: "btn primary", type: "submit", text: tr("createPerson") }),
  ]);
  shell(el("main", { class: "main stack" }, [el("h1", { class: "display", text: tr("addPerson") }), form]), { active: "add", back: "#/admin" });
}

async function renderAdminPerson(id) {
  shell(el("main", { class: "main" }, [el("p", { class: "loading", text: tr("loading") })]), { active: "people", back: "#/admin" });
  let data;
  try {
    data = await api.post(state.token, { action: "adminBook", storytellerId: id });
  } catch (error) {
    toast(messageFor(error), true);
    return;
  }
  if (parseRoute().path !== "/admin/person") return;
  paintAdminPerson(data);
}

function paintAdminPerson(data) {
  const me = data.storyteller;
  const name = el("input", { class: "text-input", value: me.name });
  const email = el("input", { class: "text-input", type: "email", value: me.email || "" });
  const reminder = el("input", { type: "checkbox" });
  reminder.checked = !!me.reminder;
  const link = api.appLink(me.token);
  const linkBox = el("input", { class: "text-input", readonly: true, value: link });
  const optional = new Set(me.optionalChapters || []);
  const cards = data.questions.filter((question) => {
    const answer = data.answers.find((item) => item.questionId === question.id);
    return answer && (answer.status === "answered" || answer.status === "skipped");
  }).map((question) => adminAnswerCard(data, question));

  const main = el("main", { class: "main stack" }, [
    el("h1", { class: "display", text: me.name }),
    progressBlock(tr("wholeBook"), data.progress.answered, data.progress.total),
    field(tr("shareLink"), linkBox),
    el("p", { class: "help", text: tr("linkHelp") }),
    el("p", { class: "meta", text: api.formatToken(me.token) }),
    el("button", { class: "btn ghost", type: "button", text: tr("copy"), onClick: () => copyText(link, linkBox) }),
    el("section", { class: "card stack" }, [
      field(tr("name"), name),
      field(tr("email"), email),
      el("label", { class: "check" }, [reminder, el("span", { text: tr("dailyEmail") })]),
      el("h2", { text: tr("theirChapters") }),
      ...(data.chapters || []).filter((chapter) => chapter.optional).map((chapter) => {
        const box = el("input", { type: "checkbox" });
        box.checked = optional.has(chapter.id);
        box.addEventListener("change", () => {
          if (box.checked) optional.add(chapter.id);
          else optional.delete(chapter.id);
        });
        return el("label", { class: "check" }, [box, el("span", { text: textOf(chapter.title) })]);
      }),
      el("button", { class: "btn primary", type: "button", text: tr("save"), onClick: async () => {
        await api.post(state.token, {
          action: "adminUpdate",
          storytellerId: me.id,
          name: name.value.trim(),
          email: email.value.trim(),
          reminder: reminder.checked,
          optionalChapters: [...optional],
          lang: me.lang,
        });
        toast(tr("savedPerson"));
        state.data = await api.post(state.token, { action: "bootstrap" });
      } }),
    ]),
    el("button", { class: "btn primary", type: "button", text: tr("exportBook"), onClick: () => downloadPdf(me.id) }),
    el("h2", { text: tr("theirBook") }),
    cards.length ? el("div", { class: "stack" }, cards) : el("p", { text: tr("noAnswers") }),
  ]);
  shell(main, { active: "people", back: "#/admin" });
}

function adminAnswerCard(data, question) {
  const answer = data.answers.find((item) => item.questionId === question.id);
  const area = el("textarea", { class: "story", rows: "6", lang: data.storyteller.lang === "en" ? "en" : "af" });
  area.value = answer?.transcript || "";
  const audioBox = el("div", { class: "audio-box" });
  const photoBox = el("div", { class: "photo-row" });
  const card = el("article", { class: "card stack" }, [
    el("p", { class: "chapter-kicker", text: textOf((data.chapters || []).find((chapter) => chapter.id === question.chapterId)?.title) }),
    el("h3", { class: "question small", text: textOf(question) }),
    answer?.status === "skipped" ? el("span", { class: "pill warn", text: tr("aside") }) : null,
    answer?.seconds ? el("p", { class: "meta", text: tr("duration", { time: api.formatDuration(answer.seconds) }) }) : null,
    audioBox,
    photoBox,
    field(tr("editWords"), area),
    answer?.transcriptOriginal ? el("details", {}, [
      el("summary", { text: tr("originalMachine") }),
      el("p", { class: "help", text: answer.transcriptOriginal }),
    ]) : null,
    el("button", { class: "btn ghost", type: "button", text: tr("saveWords"), onClick: async () => {
      await api.post(state.token, {
        action: "adminSaveTranscript",
        storytellerId: data.storyteller.id,
        questionId: question.id,
        transcript: area.value,
      });
      toast(tr("savedShort"));
    } }),
  ]);
  const latest = answer?.audioIds?.at(-1);
  if (latest) {
    api.fetchMedia(state.token, latest).then((blob) => {
      const url = URL.createObjectURL(blob);
      state.urls.push(url);
      audioBox.replaceChildren(el("audio", { controls: true, preload: "none", src: url }));
    }).catch(() => audioBox.replaceChildren(el("p", { class: "help", text: tr("audioFailed") })));
  } else audioBox.append(el("p", { class: "meta", text: tr("noAudio") }));
  for (const id of answer?.photoIds || []) {
    const img = el("img", { alt: "" });
    photoBox.append(el("figure", { class: "photo" }, [img]));
    api.fetchMedia(state.token, id).then((blob) => {
      const url = URL.createObjectURL(blob);
      state.urls.push(url);
      img.src = url;
    }).catch(() => {});
  }
  return card;
}

async function copyText(text, input) {
  try {
    await navigator.clipboard.writeText(text);
    toast(tr("copied"));
  } catch {
    input?.focus();
    input?.select();
    toast(tr("copy"));
  }
}

function registerSW() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("./sw.js").then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) {
      state.updateReady = true;
      state.updateSW = reg.waiting;
    }
    reg.addEventListener("updatefound", () => {
      const worker = reg.installing;
      worker?.addEventListener("statechange", () => {
        if (worker.state === "installed" && navigator.serviceWorker.controller) {
          state.updateReady = true;
          state.updateSW = reg.waiting;
          render();
        }
      });
    });
  }).catch(() => {});
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || state.recording) return;
    location.reload();
  });
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  state.installPrompt = event;
});
window.addEventListener("hashchange", render);
window.addEventListener("online", () => { flushOutbox().then(render); });
window.addEventListener("offline", render);

async function loadBook() {
  try {
    return await api.post(state.token, { action: "bootstrap" });
  } catch (error) {
    if (error.code === "auth") throw error;
    await new Promise((resolve) => setTimeout(resolve, 1200));
    return await api.post(state.token, { action: "bootstrap" });
  }
}

async function boot() {
  applyChrome();
  captureToken();
  state.bootError = false;
  shell(el("main", { class: "main" }, [el("p", { class: "loading", text: tr("loading") })]));
  if (!state.token) {
    render();
    return;
  }
  const slowTimer = window.setTimeout(() => {
    const node = document.querySelector(".loading");
    if (node) node.textContent = tr("slowLoading");
  }, 8000);
  try {
    state.data = await loadBook();
    state.role = state.data.role;
    state.authError = false;
    if (state.role === "storyteller" && state.data.storyteller?.lang) {
      state.lang = state.data.storyteller.lang === "en" ? "en" : "af";
      localStorage.setItem("lewensboek.lang", state.lang);
    }
    if (state.role === "storyteller") await flushOutbox();
    if (!location.hash) {
      history.replaceState(null, "", `${location.pathname}${location.search}#/${state.role === "admin" ? "admin" : "today"}`);
    }
  } catch (error) {
    if (error.code === "auth") {
      state.token = "";
      state.data = null;
      state.role = null;
      localStorage.removeItem("lewensboek.token");
      state.authError = true;
    } else {
      state.bootError = true;
    }
  } finally {
    window.clearTimeout(slowTimer);
  }
  render();
}

registerSW();
boot();
