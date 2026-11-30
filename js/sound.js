// Звуковое уведомление через Web Audio API (без внешних mp3-файлов).
let audioCtx = null;

export function initAudio() {
  if (audioCtx) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (Ctx) {
    try {
      audioCtx = new Ctx();
    } catch (err) {
      console.warn("Web Audio API недоступен:", err);
    }
  }
}

// Разблокировка аудиоконтекста при первом взаимодействии пользователя
document.addEventListener("click", () => { initAudio(); }, { once: true });

export function playNotifySound() {
  initAudio();
  if (!audioCtx) return;
  try {
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    osc.type = "sine";
    osc.frequency.setValueAtTime(660, t);
    osc.frequency.exponentialRampToValueAtTime(1240, t + 0.12);

    gain.gain.setValueAtTime(0.07, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);

    osc.start(t);
    osc.stop(t + 0.25);
  } catch (err) {
    console.warn("Ошибка звука:", err);
  }
}
