// Голосовые сообщения: запись через MediaRecorder и мини-плеер.
// Чистый ES-модуль, без сборщика.

const $ = (id) => document.getElementById(id);

const MAX_MS = 60000;
const BITRATE = 24000;

let cfg = { onRecorded: () => {}, onError: () => {}, onStateChange: () => {} };
let initialized = false;

let recorder = null;
let stream = null;
let chunks = [];
let startedAt = 0;
let uiTimer = null;
let maxTimer = null;
let cancelled = false;

// ---------- Утилиты ----------
export function formatVoiceDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m + ":" + String(s).padStart(2, "0");
}

export function isRecording() {
  return !!recorder;
}

function pickMimeType() {
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/ogg;codecs=opus",
    "audio/webm",
    "audio/ogg",
  ];
  if (typeof MediaRecorder === "undefined") return "";
  for (const type of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(type)) return type;
    } catch (_) { /* ignore */ }
  }
  return "";
}

function setRecordingUI(active) {
  $("chat-input-row")?.classList.toggle("hidden", active);
  const bar = $("voice-recording-bar");
  if (bar) {
    bar.classList.toggle("hidden", !active);
    bar.classList.toggle("flex", active);
  }
  if (!active) {
    const timer = $("voice-rec-timer");
    if (timer) timer.textContent = "0:00";
  }
  cfg.onStateChange(!!active);
  // Dynamic Island: показывает запись голосового как «активный звонок».
  if (active) {
    window.dispatchEvent(new CustomEvent("arch:recording-started", {
      detail: { startedAt },
    }));
  } else {
    window.dispatchEvent(new CustomEvent("arch:recording-ended"));
  }
}

function updateRecordingTimer() {
  const el = $("voice-rec-timer");
  if (!el) return;
  const sec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  el.textContent = formatVoiceDuration(sec);
}

function clearTimers() {
  if (uiTimer) {
    clearInterval(uiTimer);
    uiTimer = null;
  }
  if (maxTimer) {
    clearTimeout(maxTimer);
    maxTimer = null;
  }
}

function cleanupStream() {
  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
    stream = null;
  }
}

function readBlob(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Не удалось прочитать аудио"));
    reader.readAsDataURL(blob);
  });
}

async function startRecording() {
  if (recorder) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
    cfg.onError("Браузер не поддерживает запись голоса.");
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    const name = err && err.name;
    cfg.onError(
      name === "NotAllowedError" || name === "SecurityError"
        ? "Доступ к микрофону запрещён. Разрешите его в настройках браузера."
        : "Не удалось получить доступ к микрофону."
    );
    return;
  }

  const mimeType = pickMimeType();
  const options = { audioBitsPerSecond: BITRATE };
  if (mimeType) options.mimeType = mimeType;

  try {
    recorder = new MediaRecorder(stream, options);
  } catch (err) {
    try {
      recorder = new MediaRecorder(stream);
    } catch (err2) {
      cleanupStream();
      recorder = null;
      cfg.onError("Не удалось запустить запись: " + (err2.message || err.message));
      return;
    }
  }

  chunks = [];
  cancelled = false;
  startedAt = Date.now();

  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  recorder.onstop = async () => {
    const duration = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    const wasCancelled = cancelled;
    const type = recorder && recorder.mimeType ? recorder.mimeType : (mimeType || "audio/webm");
    const parts = chunks;
    chunks = [];
    clearTimers();
    cleanupStream();
    recorder = null;
    setRecordingUI(false);

    if (wasCancelled || !parts.length) return;
    try {
      const blob = new Blob(parts, { type });
      const dataUrl = await readBlob(blob);
      if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:audio/")) {
        throw new Error("Некорректный аудиофайл");
      }
      cfg.onRecorded({ dataUrl, duration, mime: type });
    } catch (err) {
      cfg.onError(err.message || "Не удалось сохранить голосовое сообщение");
    }
  };

  try {
    recorder.start(250);
  } catch (err) {
    cleanupStream();
    recorder = null;
    cfg.onError("Не удалось начать запись: " + err.message);
    return;
  }

  setRecordingUI(true);
  updateRecordingTimer();
  uiTimer = setInterval(updateRecordingTimer, 200);
  maxTimer = setTimeout(() => stopRecording(true), MAX_MS);
}

function stopRecording(send) {
  if (!recorder || recorder.state === "inactive") return;
  cancelled = !send;
  try {
    recorder.stop();
  } catch (_) {
    clearTimers();
    cleanupStream();
    recorder = null;
    setRecordingUI(false);
  }
}

export function toggleRecording() {
  if (recorder) stopRecording(true);
  else startRecording();
}

export function cancelRecording() {
  if (!recorder) return;
  stopRecording(false);
}

export function initVoice(options = {}) {
  cfg = { ...cfg, ...options };
  if (initialized) return;
  initialized = true;

  $("btn-mic")?.addEventListener("click", toggleRecording);
  $("btn-stop-voice")?.addEventListener("click", () => stopRecording(true));
  $("btn-cancel-voice")?.addEventListener("click", cancelRecording);

  // Кнопки Dynamic Island: завершить запись с отправкой / отменить.
  window.addEventListener("arch:recording-stop-request", () => stopRecording(true));
  window.addEventListener("arch:recording-cancel-request", () => stopRecording(false));

  window.addEventListener("beforeunload", () => {
    if (recorder) stopRecording(false);
  });
}

// ---------- Мини-плеер ----------
let currentAudio = null;

const ICON_PLAY = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
const ICON_PAUSE = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';

export function wireVoicePlayers(root) {
  if (!root) return;
  root.querySelectorAll(".voice-player").forEach((player) => {
    if (player.dataset.wired === "1") return;
    player.dataset.wired = "1";

    const audio = player.querySelector("audio");
    const playBtn = player.querySelector(".voice-play");
    const track = player.querySelector(".voice-track");
    const progress = player.querySelector(".voice-progress");
    const timeEl = player.querySelector(".voice-time");
    const speedBtn = player.querySelector(".voice-speed");
    const duration = Math.max(0, Number(player.dataset.duration) || 0);
    if (!audio || !playBtn || !track || !progress) return;

    const paintTime = (current) => {
      if (!timeEl) return;
      const value = Number.isFinite(current) && current > 0 ? current : 0;
      timeEl.textContent = formatVoiceDuration(value || duration);
    };

    const setPlaying = (playing) => {
      playBtn.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
      playBtn.setAttribute("aria-label", playing ? "Пауза" : "Воспроизвести");
    };

    playBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (audio.paused) {
        if (currentAudio && currentAudio !== audio) {
          try { currentAudio.pause(); } catch (_) { /* ignore */ }
        }
        currentAudio = audio;
        try {
          await audio.play();
          setPlaying(true);
        } catch (_) {
          setPlaying(false);
        }
      } else {
        audio.pause();
        setPlaying(false);
      }
    });

    audio.addEventListener("play", () => setPlaying(true));
    audio.addEventListener("pause", () => setPlaying(false));
    audio.addEventListener("ended", () => {
      audio.currentTime = 0;
      progress.style.width = "0%";
      paintTime(duration);
      setPlaying(false);
      if (currentAudio === audio) currentAudio = null;
    });

    audio.addEventListener("timeupdate", () => {
      const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
      const ratio = total > 0 ? Math.min(1, audio.currentTime / total) : 0;
      progress.style.width = (ratio * 100).toFixed(2) + "%";
      paintTime(audio.currentTime > 0 ? audio.currentTime : duration);
    });

    audio.addEventListener("loadedmetadata", () => {
      if (audio.duration && Number.isFinite(audio.duration) && timeEl && audio.paused) {
        timeEl.textContent = formatVoiceDuration(audio.duration);
      }
    });

    track.addEventListener("click", (e) => {
      e.stopPropagation();
      const rect = track.getBoundingClientRect();
      if (!rect.width) return;
      const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
      if (!total) return;
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      audio.currentTime = ratio * total;
      progress.style.width = (ratio * 100).toFixed(2) + "%";
    });

    speedBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      const rates = [1, 1.5, 2];
      const current = Number(audio.playbackRate) || 1;
      const next = rates[(rates.indexOf(current) + 1) % rates.length] || 1;
      audio.playbackRate = next;
      speedBtn.textContent = next + "x";
    });

    paintTime(duration);
    setPlaying(false);
  });
}
