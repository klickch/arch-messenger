// Звуки интерфейса и звонков через Web Audio API (без внешних mp3-файлов).
let audioCtx = null;
let ringbackTimer = null;

export function initAudio() {
  if (audioCtx) return audioCtx;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (Ctx) {
    try {
      audioCtx = new Ctx();
    } catch (err) {
      console.warn("Web Audio API недоступен:", err);
    }
  }
  return audioCtx;
}

function ctxReady() {
  initAudio();
  if (!audioCtx) return null;
  if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  return audioCtx;
}

// Разблокировка аудиоконтекста при первом взаимодействии пользователя
document.addEventListener("click", () => { initAudio(); }, { once: true });

// Одиночный мягкий тон с плавной огибающей.
function tone(ctx, { freq, at = 0, duration = 0.18, volume = 0.08, type = "sine", endFreq = null }) {
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, t + duration);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(volume, t + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  osc.start(t);
  osc.stop(t + duration + 0.02);
}

export function playNotifySound() {
  const ctx = ctxReady();
  if (!ctx) return;
  try {
    tone(ctx, { freq: 660, duration: 0.24, volume: 0.07, endFreq: 1240 });
  } catch (err) {
    console.warn("Ошибка звука:", err);
  }
}

// ---------- Звуки звонка ----------
function ringbackBeep() {
  const ctx = ctxReady();
  if (!ctx) return;
  try {
    // Два коротких гудка, похожих на Telegram/Discord.
    tone(ctx, { freq: 440, at: 0, duration: 0.32, volume: 0.05 });
    tone(ctx, { freq: 480, at: 0.38, duration: 0.32, volume: 0.05 });
  } catch (err) {
    console.warn("Гудки:", err);
  }
}

export function startRingback() {
  stopRingback();
  ringbackBeep();
  ringbackTimer = setInterval(ringbackBeep, 2500);
}

export function stopRingback() {
  if (ringbackTimer) {
    clearInterval(ringbackTimer);
    ringbackTimer = null;
  }
}

export function playCallConnected() {
  stopRingback();
  const ctx = ctxReady();
  if (!ctx) return;
  try {
    // Короткий двойной восходящий тон.
    tone(ctx, { freq: 620, at: 0, duration: 0.12, volume: 0.08 });
    tone(ctx, { freq: 930, at: 0.13, duration: 0.18, volume: 0.08 });
  } catch (err) {
    console.warn("Звук соединения:", err);
  }
}

export function playCallEnded() {
  stopRingback();
  const ctx = ctxReady();
  if (!ctx) return;
  try {
    // Короткий нисходящий двойной тон.
    tone(ctx, { freq: 620, at: 0, duration: 0.14, volume: 0.075 });
    tone(ctx, { freq: 410, at: 0.15, duration: 0.24, volume: 0.075 });
  } catch (err) {
    console.warn("Звук завершения:", err);
  }
}

export function playMuteToggle(isMuted) {
  const ctx = ctxReady();
  if (!ctx) return;
  try {
    // Щелчок чуть ниже при выключении и чуть выше при включении.
    tone(ctx, {
      freq: isMuted ? 300 : 520,
      duration: 0.055,
      volume: 0.055,
      type: "triangle",
      endFreq: isMuted ? 220 : 620,
    });
  } catch (err) {
    console.warn("Звук микрофона:", err);
  }
}
