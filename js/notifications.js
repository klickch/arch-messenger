// Системные уведомления и локальный «без звука» для чатов.
// Чистый ES-модуль, без сборщика. Список заглушённых чатов хранится
// в localStorage (arch_muted_chats) и не требует записи в Firestore.

const $ = (id) => document.getElementById(id);

const MUTE_KEY = "arch_muted_chats";

let muted = new Set(loadMuted());
let cfg = {
  getCurrentChatId: () => null,
  onOpenChat: () => {},
  toast: () => {},
};

function loadMuted() {
  try {
    const raw = JSON.parse(localStorage.getItem(MUTE_KEY) || "[]");
    return Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : [];
  } catch (_) {
    return [];
  }
}

function persistMuted() {
  try {
    localStorage.setItem(MUTE_KEY, JSON.stringify([...muted]));
  } catch (_) { /* приватный режим */ }
}

export function isChatMuted(chatId) {
  return !!chatId && muted.has(chatId);
}

export function toggleChatMute(chatId) {
  if (!chatId) return false;
  if (muted.has(chatId)) muted.delete(chatId);
  else muted.add(chatId);
  persistMuted();
  updateChatMuteButton(chatId);
  window.dispatchEvent(
    new CustomEvent("arch:mute-change", {
      detail: { chatId, muted: muted.has(chatId) },
    })
  );
  return muted.has(chatId);
}

// Обновляет колокольчик в шапке активного чата.
export function updateChatMuteButton(chatId) {
  const btn = $("btn-chat-mute");
  if (!btn) return;
  const active = !!chatId;
  btn.classList.toggle("hidden", !active);
  const isMuted = active && muted.has(chatId);
  btn.classList.toggle("muted", isMuted);
  btn.setAttribute("aria-pressed", isMuted ? "true" : "false");
  btn.setAttribute("title", isMuted ? "Со звуком" : "Без звука");
  btn.setAttribute("aria-label", isMuted ? "Включить звук чата" : "Отключить звук чата");
  const slash = $("mute-slash");
  if (slash) slash.classList.toggle("hidden", !isMuted);
}

// ---------- Разрешение на системные уведомления ----------
export function updateNotificationStatus() {
  const el = $("notifications-status");
  const btn = $("btn-enable-notifications");
  if (!el || !btn) return;

  if (typeof Notification === "undefined") {
    el.textContent = "Не поддерживаются";
    btn.textContent = "Уведомления недоступны";
    btn.disabled = true;
    return;
  }
  if (Notification.permission === "granted") {
    el.textContent = "Включены";
    btn.textContent = "Системные уведомления включены";
    btn.disabled = true;
  } else if (Notification.permission === "denied") {
    el.textContent = "Запрещены в браузере";
    btn.textContent = "Уведомления запрещены";
    btn.disabled = true;
  } else {
    el.textContent = "Выключены";
    btn.textContent = "Включить системные уведомления";
    btn.disabled = false;
  }
}

export function requestNotificationPermission() {
  if (typeof Notification === "undefined") {
    cfg.toast("Уведомления", "Браузер не поддерживает системные уведомления.");
    return;
  }
  if (Notification.permission === "granted") {
    updateNotificationStatus();
    return;
  }
  if (Notification.permission === "denied") {
    cfg.toast("Уведомления", "Разрешение заблокировано в настройках браузера.");
    updateNotificationStatus();
    return;
  }
  try {
    const result = Notification.requestPermission();
    if (result && typeof result.then === "function") {
      result
        .then((permission) => {
          updateNotificationStatus();
          if (permission === "granted") {
            cfg.toast("Уведомления", "Системные уведомления включены.");
          }
        })
        .catch(() => {});
    } else {
      // Старые браузеры с колбэком.
      setTimeout(updateNotificationStatus, 300);
    }
  } catch (_) {
    updateNotificationStatus();
  }
}

// Показывает системное уведомление, если окно свёрнуто или открыт другой чат.
export function notifySystemMessage({ chatId, title, body, icon } = {}) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  if (!chatId) return;
  const current = cfg.getCurrentChatId();
  if (!document.hidden && chatId === current) return;
  try {
    const notification = new Notification(title || "ArchMessenger", {
      body: body || "Новое сообщение",
      icon: icon || "./icon.png",
      tag: "arch-msg-" + chatId,
      renotify: true,
    });
    notification.onclick = () => {
      try { window.focus(); } catch (_) { /* ignore */ }
      cfg.onOpenChat(chatId);
      notification.close();
    };
  } catch (_) {
    // Некоторые браузеры бросают исключение без пользовательского жеста.
  }
}

export function initNotifications(options = {}) {
  cfg = { ...cfg, ...options };

  $("btn-chat-mute")?.addEventListener("click", () => {
    const id = cfg.getCurrentChatId();
    if (id) toggleChatMute(id);
  });
  $("btn-enable-notifications")?.addEventListener("click", requestNotificationPermission);

  updateNotificationStatus();
  updateChatMuteButton(cfg.getCurrentChatId());
  window.addEventListener("arch:auth", () => updateNotificationStatus());
}
