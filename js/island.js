// Dynamic Island: компактная «капсула» сверху окна.
// Модуль ничего не знает о Firebase — состояния приходят через CustomEvent:
//   arch:call-incoming / arch:call-incoming-dismiss / arch:call-active /
//   arch:call-connected / arch:call-muted / arch:call-ended
//   arch:notify, arch:music-state, online/offline
// Кнопки звонка вызывают публичное API calls.js, музыка — music.js.

import { setAvatarElement } from "./utils.js";
import {
  acceptIncomingCall,
  rejectIncomingCall,
  toggleCallMic,
} from "./calls.js";
import {
  musicToggle,
  musicNext,
  musicPrev,
  musicSeek,
  musicToggleBass,
} from "./music.js";

const $ = (id) => document.getElementById(id);

const STATE_OFFSET = {
  // Даже компактная капсула должна иметь свою полосу сверху,
  // иначе на узких экранах она перекрывает кнопки шапки чата.
  idle: 44,
  net: 54,
  online: 54,
  music: 60,
  "music-expanded": 142,
  notify: 92,
  incoming: 118,
  "active-call": 98,
  recording: 98,
};

let cfg = {
  onOpenChat: () => {},
  toast: () => {},
};

let initialized = false;

let incoming = null;      // { name, color, avatarUrl, withVideo }
let activeCall = null;    // { name, color, avatarUrl, withVideo, startedAt, muted }
let recording = null;     // { startedAt } — запись голосового сообщения
let notify = null;        // { chatId, chatType, members, title, preview, count }
let music = null;         // состояние из music.js
let musicExpanded = false;
let network = null;       // "offline" | "online" | null

let notifyTimer = null;
let onlineTimer = null;
let callTimer = null;
let progressSeeking = false;

function fmtTimer(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const mm = String(Math.floor(total / 60)).padStart(2, "0");
  const ss = String(total % 60).padStart(2, "0");
  return mm + ":" + ss;
}

function computeState() {
  if (incoming) return "incoming";
  if (activeCall) return "active-call";
  if (recording) return "recording";
  if (notify) return "notify";
  if (music && music.hasTrack) return musicExpanded ? "music-expanded" : "music";
  if (network === "offline") return "net";
  if (network === "online") return "online";
  return "idle";
}

function syncOffset(state) {
  const px = STATE_OFFSET[state] != null ? STATE_OFFSET[state] : 92;
  document.documentElement.style.setProperty("--island-offset", px + "px");
}

function render() {
  const capsule = $("island-capsule");
  if (!capsule) return;
  const state = computeState();
  if (capsule.dataset.state !== state) {
    capsule.dataset.state = state;
    syncOffset(state);
  }
  // Полоса острова зарезервирована всегда: в idle она компактная,
  // в остальных состояниях — выше (см. STATE_OFFSET).
  document.body.classList.add("island-raised");
  // Титл вкладки не трогаем — только визуальные состояния.
  updateIncomingDom();
  updateCallDom();
  updateMusicDom();
  updateNotifyDom();
}

// ---------- Входящий звонок ----------
function updateIncomingDom() {
  if (!incoming) return;
  const avatar = $("island-incoming-avatar");
  if (avatar) setAvatarElement(avatar, incoming.avatarUrl, incoming.name, incoming.color);
  const name = $("island-incoming-name");
  if (name) name.textContent = `Вам звонит «${incoming.name || "Пользователь"}»`;
  const type = $("island-incoming-type");
  if (type) type.textContent = incoming.withVideo ? "Видеозвонок" : "Аудиозвонок";
}

async function onAcceptCall(e) {
  if (e) e.stopPropagation();
  if (!incoming) return;
  try {
    await acceptIncomingCall();
  } catch (err) {
    cfg.toast("Звонок", (err && err.message) || "Не удалось принять звонок.");
  }
}

async function onRejectCall(e) {
  if (e) e.stopPropagation();
  if (!incoming) return;
  try {
    await rejectIncomingCall();
  } catch (err) {
    cfg.toast("Звонок", (err && err.message) || "Не удалось отклонить звонок.");
  }
}

// ---------- Активный звонок ----------
function updateCallDom() {
  const isRecording = !activeCall && !!recording;
  if (!activeCall && !recording) return;
  const name = $("island-call-name");
  if (name) {
    name.textContent = isRecording
      ? "Запись голосового"
      : (activeCall.name || "Звонок");
  }
  const mic = $("island-call-mic");
  if (mic) {
    mic.classList.toggle("island-call-mic--off", !isRecording && !!activeCall.muted);
    mic.setAttribute("title", isRecording ? "Идёт запись" : (activeCall.muted ? "Микрофон выключен" : "Микрофон включён"));
  }
  const muteBtn = $("island-mute-mic");
  if (muteBtn) {
    const muted = !isRecording && !!activeCall.muted;
    muteBtn.classList.toggle("island-ctrl-off", muted);
    muteBtn.setAttribute("aria-pressed", muted ? "true" : "false");
    muteBtn.setAttribute("title", muted ? "Включить микрофон" : "Выключить микрофон");
    muteBtn.setAttribute("aria-label", muted ? "Включить микрофон" : "Выключить микрофон");
  }
  updateCallTimer();
}

function updateCallTimer() {
  const el = $("island-call-timer");
  if (!el) return;
  const startedAt = activeCall
    ? activeCall.startedAt
    : (recording ? recording.startedAt : 0);
  const sec = startedAt
    ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
    : 0;
  el.textContent = fmtTimer(sec);
}

function startCallTimer() {
  stopCallTimer();
  updateCallTimer();
  callTimer = setInterval(updateCallTimer, 1000);
}

function stopCallTimer() {
  if (callTimer) {
    clearInterval(callTimer);
    callTimer = null;
  }
}

function onToggleMic(e) {
  if (e) e.stopPropagation();
  if (!activeCall) return;
  try {
    toggleCallMic();
  } catch (_) { /* ignore */ }
}

function onEndCall(e) {
  if (e) e.stopPropagation();
  if (recording && !activeCall) {
    window.dispatchEvent(new CustomEvent("arch:recording-stop-request"));
    return;
  }
  window.dispatchEvent(new CustomEvent("arch:call-hangup-request"));
}

// ---------- Уведомление ----------
function updateNotifyDom() {
  if (!notify) return;
  const title = $("island-notify-title");
  if (title) {
    title.textContent = notify.count > 1
      ? `Пришло уведомлений (${notify.count})`
      : "Пришло уведомление (1)";
  }
  const sender = $("island-notify-sender");
  if (sender) sender.textContent = notify.title || "Пользователь";
  const preview = $("island-notify-preview");
  if (preview) preview.textContent = notify.preview || "";
  const avatar = $("island-notify-avatar");
  if (avatar) setAvatarElement(avatar, notify.avatarUrl, notify.title, notify.color);
}

function openNotifyChat() {
  const n = notify;
  if (!n) return;
  notify = null;
  if (notifyTimer) {
    clearTimeout(notifyTimer);
    notifyTimer = null;
  }
  render();
  cfg.onOpenChat({
    chatId: n.chatId,
    chatType: n.chatType,
    members: n.members,
  });
}

function onNotify(e) {
  const d = e.detail || {};
  if (!d.chatId) return;
  const sameChat = notify && notify.chatId === d.chatId;
  notify = {
    chatId: d.chatId,
    chatType: d.chatType || "dm",
    members: Array.isArray(d.members) ? d.members : [],
    title: d.title || "Пользователь",
    preview: d.preview || "",
    avatarUrl: d.avatarUrl || "",
    color: d.color || "#2b5278",
    count: sameChat ? (notify.count || 1) + 1 : 1,
  };
  if (notifyTimer) clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => {
    notifyTimer = null;
    notify = null;
    render();
  }, 4500);
  render();
}

// ---------- Музыка ----------
function updateMusicDom() {
  if (!music) return;
  const title = music.title || "Трек";
  const artist = music.artist || "";
  ["island-music-title", "island-music-title2"].forEach((id) => {
    const el = $(id);
    if (el) el.textContent = title;
  });
  const artistEl = $("island-music-artist2");
  if (artistEl) artistEl.textContent = artist || "Неизвестный исполнитель";

  const playing = !!music.playing;
  ["island-music-eq", "island-music-eq2"].forEach((id) => {
    const el = $(id);
    if (el) el.classList.toggle("paused", !playing);
  });

  const play = $("island-music-play");
  if (play) {
    play.textContent = playing ? "⏸" : "▶";
    play.setAttribute("aria-label", playing ? "Пауза" : "Играть");
    play.setAttribute("title", playing ? "Пауза" : "Играть");
  }

  const bass = $("island-music-bass");
  if (bass) {
    bass.classList.toggle("active", !!music.bassBoost);
    bass.setAttribute("aria-pressed", music.bassBoost ? "true" : "false");
  }

  const progress = $("island-music-progress");
  if (progress && !progressSeeking) {
    const dur = Number(music.duration) || 0;
    const cur = Number(music.current) || 0;
    progress.value = dur > 0 ? String(Math.round((cur / dur) * 1000)) : "0";
  }
}

function onMusicState(e) {
  const d = e.detail || {};
  music = d && d.hasTrack ? { ...d } : null;
  if (!music) musicExpanded = false;
  render();
}

// ---------- Сеть ----------
function onOffline() {
  network = "offline";
  if (onlineTimer) {
    clearTimeout(onlineTimer);
    onlineTimer = null;
  }
  render();
}

function onOnline() {
  const wasOffline = network === "offline";
  if (!wasOffline) return;
  network = "online";
  render();
  if (onlineTimer) clearTimeout(onlineTimer);
  onlineTimer = setTimeout(() => {
    onlineTimer = null;
    network = null;
    render();
  }, 2000);
}

// ---------- Слушатели ----------
function wire() {
  const capsule = $("island-capsule");
  if (!capsule) return;

  $("island-accept-call")?.addEventListener("click", onAcceptCall);
  $("island-reject-call")?.addEventListener("click", onRejectCall);
  $("island-mute-mic")?.addEventListener("click", onToggleMic);
  $("island-end-call")?.addEventListener("click", onEndCall);

  capsule.addEventListener("click", (e) => {
    if (e.target.closest("button, input, a")) return;
    const state = capsule.dataset.state;
    if (state === "notify") openNotifyChat();
    else if (state === "music" || state === "music-expanded") {
      musicExpanded = !musicExpanded;
      render();
    }
  });
  capsule.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    if (e.target.closest("button, input, a")) return;
    e.preventDefault();
    capsule.click();
  });

  $("island-music-play")?.addEventListener("click", (e) => {
    e.stopPropagation();
    musicToggle();
  });
  $("island-music-prev")?.addEventListener("click", (e) => {
    e.stopPropagation();
    musicPrev();
  });
  $("island-music-next")?.addEventListener("click", (e) => {
    e.stopPropagation();
    musicNext();
  });
  $("island-music-bass")?.addEventListener("click", (e) => {
    e.stopPropagation();
    musicToggleBass();
  });

  const progress = $("island-music-progress");
  if (progress) {
    progress.addEventListener("pointerdown", () => { progressSeeking = true; });
    progress.addEventListener("input", () => { progressSeeking = true; });
    progress.addEventListener("change", () => {
      musicSeek((Number(progress.value) || 0) / 1000);
      progressSeeking = false;
    });
    progress.addEventListener("pointerup", () => { progressSeeking = false; });
    progress.addEventListener("pointercancel", () => { progressSeeking = false; });
  }

  window.addEventListener("arch:call-incoming", (e) => {
    const d = e.detail || {};
    incoming = {
      name: d.name || d.callerName || "Пользователь",
      color: d.color || d.callerColor || "#2b5278",
      avatarUrl: d.avatarUrl || d.callerAvatar || "",
      withVideo: !!d.withVideo,
    };
    render();
  });
  window.addEventListener("arch:call-incoming-dismiss", () => {
    if (!incoming) return;
    incoming = null;
    render();
  });
  window.addEventListener("arch:call-active", (e) => {
    const d = e.detail || {};
    activeCall = {
      name: d.name || "Пользователь",
      color: d.color || "#2b5278",
      avatarUrl: d.avatarUrl || "",
      withVideo: !!d.withVideo,
      startedAt: Number(d.startedAt) || 0,
      muted: !!d.muted,
    };
    incoming = null;
    startCallTimer();
    render();
  });
  window.addEventListener("arch:call-connected", (e) => {
    if (!activeCall) return;
    const d = e.detail || {};
    activeCall.startedAt = Number(d.startedAt) || Date.now();
    activeCall.muted = !!d.muted;
    startCallTimer();
    render();
  });
  window.addEventListener("arch:call-muted", (e) => {
    if (!activeCall) return;
    activeCall.muted = !!(e.detail && e.detail.muted);
    render();
  });
  window.addEventListener("arch:call-ended", () => {
    incoming = null;
    activeCall = null;
    if (!recording) stopCallTimer();
    render();
  });

  // Запись голосового сообщения из voice.js.
  window.addEventListener("arch:recording-started", (e) => {
    recording = {
      startedAt: Number(e.detail && e.detail.startedAt) || Date.now(),
    };
    startCallTimer();
    render();
  });
  window.addEventListener("arch:recording-ended", () => {
    if (!recording) return;
    recording = null;
    if (!activeCall) stopCallTimer();
    render();
  });

  window.addEventListener("arch:notify", onNotify);
  window.addEventListener("arch:music-state", onMusicState);
  window.addEventListener("offline", onOffline);
  window.addEventListener("online", onOnline);

  window.addEventListener("arch:auth", () => {
    incoming = null;
    activeCall = null;
    recording = null;
    notify = null;
    network = null;
    if (notifyTimer) { clearTimeout(notifyTimer); notifyTimer = null; }
    if (onlineTimer) { clearTimeout(onlineTimer); onlineTimer = null; }
    stopCallTimer();
    render();
  });
  window.addEventListener("arch:unauth", () => {
    incoming = null;
    activeCall = null;
    recording = null;
    notify = null;
    music = null;
    network = null;
    musicExpanded = false;
    if (notifyTimer) { clearTimeout(notifyTimer); notifyTimer = null; }
    if (onlineTimer) { clearTimeout(onlineTimer); onlineTimer = null; }
    stopCallTimer();
    render();
  });

  if (navigator.onLine === false) network = "offline";
  // dataset.state уже "idle" из разметки, поэтому выставляем отступ явно.
  syncOffset(capsule.dataset.state || "idle");
  render();
}

export function initIsland(options = {}) {
  cfg = { ...cfg, ...options };
  if (initialized) return;
  initialized = true;
  wire();
}
