// Скрытая админ-консоль ArchMessenger и общие помощники идентичности:
// градиентные ники и кликабельные статус-иконки.
// Модуль подключается обычным ES-импортом и не требует сборщика.

import { db } from "./auth.js";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import { processAvatarFile, openModal, closeModal } from "./utils.js";

const $ = (id) => document.getElementById(id);

export const ADMIN_USERNAMES = ["klickch", "klickch2"];

export function isAdminUsername(raw) {
  const u = String(raw || "").trim().toLowerCase();
  return ADMIN_USERNAMES.includes(u);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function normalizeHex(v) {
  const s = String(v || "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : "";
}

// ---------- Кэш профилей для иконок ----------
const profilesByUid = new Map();

export function registerProfile(profile) {
  if (!profile || !profile.uid) return;
  const prev = profilesByUid.get(profile.uid) || {};
  profilesByUid.set(profile.uid, { ...prev, ...profile });
}

function gradientOf(profile) {
  const g = profile && profile.nameGradient;
  if (!g || typeof g !== "object") return null;
  const c1 = normalizeHex(g.c1);
  const c2 = normalizeHex(g.c2);
  return c1 && c2 ? { c1, c2 } : null;
}

function statusIconOf(profile) {
  const s = profile && profile.statusIcon;
  if (!s || typeof s !== "object") return null;
  const url = String(s.dataUrl || "");
  if (!/^(data:image\/(?:png|jpe?g|webp|svg\+xml)(?:;[^,]*)?,|https?:\/\/)/i.test(url)) {
    return null;
  }
  if (url.length > 160 * 1024) return null;
  return {
    dataUrl: url,
    title: String(s.title || "").slice(0, 80),
    reason: String(s.reason || "").slice(0, 500),
    howToGet: String(s.howToGet || "").slice(0, 500),
  };
}

// Имя пользователя с градиентом (без иконки). Возвращает готовый HTML.
export function gradientNameHtml(profile, fallbackName, opts = {}) {
  const name = String((profile && profile.displayName) || fallbackName || "Пользователь");
  const g = gradientOf(profile);
  const cls = opts.className ? ` ${opts.className}` : "";
  if (g) {
    return `<span class="user-gradient-name${cls}" style="background:linear-gradient(90deg,${g.c1},${g.c2});-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;color:transparent">${escapeHtml(name)}</span>`;
  }
  const color = normalizeHex(opts.color) || "";
  const style = color ? ` style="color:${color}"` : "";
  return `<span class="user-gradient-name${cls}"${style}>${escapeHtml(name)}</span>`;
}

// Кликабельная статус-иконка 16×16 (без текста).
// Используем span, чтобы не вкладывать <button> в кнопку строки чата.
export function statusIconHtml(profile) {
  const icon = statusIconOf(profile);
  if (!icon) return "";
  const uid = escapeHtml(profile.uid || "");
  const title = escapeHtml(icon.title || "Статус");
  return `<span class="status-icon-btn" role="button" tabindex="0" data-status-uid="${uid}" title="${title}" aria-label="${title}"><img class="status-icon-img" src="${escapeHtml(icon.dataUrl)}" width="16" height="16" alt=""></span>`;
}

// Имя + иконка одной строкой.
export function identityInlineHtml(profile, fallbackName, opts = {}) {
  return `<span class="user-identity">${gradientNameHtml(profile, fallbackName, opts)}${statusIconHtml(profile)}</span>`;
}

// ---------- Модалка статус-иконки ----------
let identityUIReady = false;

function ensureIdentityUI() {
  if (identityUIReady) return;
  identityUIReady = true;

  const modal = $("status-icon-modal");
  $("status-icon-close")?.addEventListener("click", () => closeModal(modal));
  modal?.addEventListener("click", (e) => {
    if (e.target === modal) closeModal(modal);
  });

  // Перехват в capture-фазе, чтобы клик по иконке не открывал чат.
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-status-uid]");
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    showStatusIcon(btn.dataset.statusUid);
  }, true);

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const btn = e.target.closest && e.target.closest("[data-status-uid]");
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    showStatusIcon(btn.dataset.statusUid);
  }, true);
}

async function showStatusIcon(uid) {
  if (!uid) return;
  let profile = profilesByUid.get(uid);
  if (!profile) {
    try {
      const snap = await getDoc(doc(db, "users", uid));
      if (!snap.exists()) return;
      profile = { uid, ...snap.data() };
      registerProfile(profile);
    } catch (_) {
      return;
    }
  }
  const icon = statusIconOf(profile);
  if (!icon) return;
  const img = $("status-icon-img");
  const title = $("status-icon-title");
  const reason = $("status-icon-reason");
  const how = $("status-icon-howto");
  if (img) img.src = icon.dataUrl;
  if (title) title.textContent = icon.title || "Статус";
  if (reason) reason.textContent = icon.reason || "Информация не указана.";
  if (how) how.textContent = icon.howToGet || "Информация не указана.";
  openModal($("status-icon-modal"));
}

// ---------- Встроенные статус-иконки ----------
const ICON_PRESETS = {
  verified: {
    c1: "#22c55e", c2: "#10b981",
    title: "Verified",
    reason: "Этот пользователь был проверен автором мессенджера.",
    howToGet: "Выдаётся лично создателем ArchMessenger за доверие и активность.",
  },
  supporter: {
    c1: "#38bdf8", c2: "#1793d1",
    title: "Supporter",
    reason: "Помог(ла) развитию проекта ArchMessenger (идеями, тестами, дизайном или сборкой).",
    howToGet: "Предложите крутую идею, найдите важный баг или помогите с развитием проекта.",
  },
  developer: {
    c1: "#fde047", c2: "#f59e0b",
    title: "Developer",
    reason: "Создатель и главный разработчик проекта ArchMessenger.",
    howToGet: "Уникальный статус автора мессенджера.",
  },
};

function badgeDataUrl(c1, c2) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><path d="M32 3 L38.9 12.1 L50.2 9.8 L47.9 21.1 L57 28 L47.9 34.9 L50.2 46.2 L38.9 43.9 L32 53 L25.1 43.9 L13.8 46.2 L16.1 34.9 L7 28 L16.1 21.1 L13.8 9.8 L25.1 12.1 Z" fill="url(#g)" stroke="rgba(0,0,0,0.28)" stroke-width="1.5" stroke-linejoin="round"/><path d="M21 28.5 L28.5 36 L43 21" fill="none" stroke="#ffffff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

// ---------- Парсер команд ----------
const PARAM_KEYS = "причина|срок|цвет2|цвет|имя|текст|название|за_что|как_получить";
const PARAM_RE = new RegExp(
  `(^|[\\s])(${PARAM_KEYS})\\s*:\\s*(?:"([^"]*)"|'([^']*)'|([^\\s]+))`,
  "gi"
);
const MENTION_RE = /@([a-z0-9_]{3,20})/gi;

function parseCommand(input) {
  const raw = String(input || "").trim();
  const m = raw.match(/^(\S+)([\s\S]*)$/);
  const cmd = m ? m[1].toLowerCase() : "";
  const rest = m ? m[2] : "";
  const fields = {};
  PARAM_RE.lastIndex = 0;
  let pm;
  while ((pm = PARAM_RE.exec(rest))) {
    const key = pm[2].toLowerCase();
    fields[key] = pm[3] !== undefined ? pm[3] : pm[4] !== undefined ? pm[4] : pm[5];
  }
  const mentions = [];
  MENTION_RE.lastIndex = 0;
  let mm;
  while ((mm = MENTION_RE.exec(rest))) mentions.push(mm[1].toLowerCase());
  const cleaned = rest
    .replace(PARAM_RE, " ")
    .replace(MENTION_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
  return { raw, cmd, rest, fields, mentions, cleaned };
}

// Возвращает { valid, permanent, ms }.
function parseDuration(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return { valid: true, permanent: true, ms: 0 };
  if (["perm", "permanent", "навсегда", "forever", "вечно"].includes(s)) {
    return { valid: true, permanent: true, ms: 0 };
  }
  let total = 0;
  const re = /(\d+)\s*([smhd])/g;
  let m;
  while ((m = re.exec(s))) {
    const n = Number(m[1]);
    const unit = m[2];
    const mult = unit === "s" ? 1000 : unit === "m" ? 60000 : unit === "h" ? 3600000 : 86400000;
    total += n * mult;
  }
  if (!total) return { valid: false, permanent: false, ms: 0 };
  return { valid: true, permanent: false, ms: total };
}

function formatDuration(ms) {
  let sec = Math.max(0, Math.round(ms / 1000));
  const d = Math.floor(sec / 86400);
  sec %= 86400;
  const h = Math.floor(sec / 3600);
  sec %= 3600;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  const parts = [];
  if (d) parts.push(d + "д");
  if (h) parts.push(h + "ч");
  if (m) parts.push(m + "м");
  if (s && !d) parts.push(s + "с");
  return parts.join(" ") || "0с";
}

function formatUntil(ts) {
  return new Date(Number(ts)).toLocaleString("ru-RU", {
    day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

function isActiveUntil(flag, until) {
  if (flag !== true) return false;
  const t = Number(until) || 0;
  return !t || t > Date.now();
}

// ---------- Состояние консоли ----------
let ctx = {
  getCurrentChat: () => ({ id: null, type: null, meta: null }),
  getMe: () => ({ uid: "", name: "Администратор" }),
  toast: () => {},
};

let adminEnabled = false;
let uiReady = false;
let history = [];
let historyIndex = -1;
let builderTarget = null;
let iconCells = new Array(256).fill("");
let iconColor = "#22c55e";
let iconErase = false;
let iconUploadData = "";
let iconDrawing = false;

const TERM_HISTORY_KEY = "arch:admin:history";

function loadHistory() {
  try {
    const raw = localStorage.getItem(TERM_HISTORY_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    history = Array.isArray(arr) ? arr.filter((x) => typeof x === "string").slice(-100) : [];
  } catch (_) {
    history = [];
  }
  historyIndex = history.length;
}

function pushHistory(cmd) {
  if (!cmd) return;
  if (!history.length || history[history.length - 1] !== cmd) history.push(cmd);
  if (history.length > 100) history = history.slice(-100);
  historyIndex = history.length;
  try {
    localStorage.setItem(TERM_HISTORY_KEY, JSON.stringify(history));
  } catch (_) { /* ignore */ }
}

// ---------- Вывод ----------
function outputEl() {
  return $("admin-term-output");
}

function termPrint(text, cls = "") {
  const box = outputEl();
  if (!box) return;
  const line = document.createElement("div");
  line.className = "term-line" + (cls ? " " + cls : "");
  line.textContent = String(text == null ? "" : text);
  box.appendChild(line);
  box.scrollTop = box.scrollHeight;
}

function termPrintHtml(html, cls = "") {
  const box = outputEl();
  if (!box) return;
  const line = document.createElement("div");
  line.className = "term-line" + (cls ? " " + cls : "");
  line.innerHTML = html;
  box.appendChild(line);
  box.scrollTop = box.scrollHeight;
}

function termClear() {
  const box = outputEl();
  if (box) box.innerHTML = "";
}

// ---------- Открытие/закрытие ----------
export function isAdminConsoleOpen() {
  const el = $("admin-terminal");
  return !!el && !el.classList.contains("hidden");
}

function openTerminal() {
  if (!adminEnabled) return;
  const el = $("admin-terminal");
  if (!el) return;
  el.classList.remove("hidden");
  el.classList.add("admin-term-open");
  setTimeout(() => $("admin-term-input")?.focus(), 30);
  termPrint("ArchMessenger admin terminal. Введите help для списка команд.", "term-dim");
}

function closeTerminal() {
  const el = $("admin-terminal");
  if (!el) return;
  el.classList.remove("admin-term-open");
  el.classList.add("hidden");
  hideIconBuilder();
}

export function toggleAdminConsole() {
  if (!adminEnabled) return;
  if (isAdminConsoleOpen()) closeTerminal();
  else openTerminal();
}

// ---------- Доступ ----------
export function setAdminIdentity(username) {
  ensureIdentityUI();
  adminEnabled = isAdminUsername(username);
  const btn = $("btn-admin-terminal");
  if (btn) {
    btn.classList.toggle("hidden", !adminEnabled);
    btn.classList.toggle("md:flex", adminEnabled);
  }
  if (!adminEnabled && isAdminConsoleOpen()) closeTerminal();
}

export function initAdmin(options = {}) {
  ensureIdentityUI();
  ctx = { ...ctx, ...options };
  if (uiReady) return;
  uiReady = true;
  loadHistory();

  $("btn-admin-terminal")?.addEventListener("click", toggleAdminConsole);
  $("admin-term-close")?.addEventListener("click", closeTerminal);
  $("admin-term-backdrop")?.addEventListener("click", closeTerminal);

  document.addEventListener("keydown", (e) => {
    if (!adminEnabled) return;
    if (e.key === "Escape" && isAdminConsoleOpen()) {
      e.preventDefault();
      closeTerminal();
      return;
    }
    const el = document.activeElement;
    const tag = String(el && el.tagName || "").toUpperCase();
    const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!(el && el.isContentEditable);
    if (inField) return;
    if (e.code === "Backquote" || e.key === "F2") {
      e.preventDefault();
      toggleAdminConsole();
    }
  });

  const input = $("admin-term-input");
  input?.addEventListener("keydown", (e) => {
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!history.length) return;
      historyIndex = Math.max(0, historyIndex - 1);
      input.value = history[historyIndex] || "";
      input.setSelectionRange(input.value.length, input.value.length);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!history.length) return;
      historyIndex = Math.min(history.length, historyIndex + 1);
      input.value = historyIndex >= history.length ? "" : history[historyIndex] || "";
      input.setSelectionRange(input.value.length, input.value.length);
    }
  });

  $("admin-term-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const value = String(input?.value || "").trim();
    if (!value) return;
    if (input) input.value = "";
    pushHistory(value);
    termPrint("> " + value, "term-cmd");
    runCommand(value).catch((err) => termPrint("Ошибка: " + (err.message || err), "term-error"));
  });

  setupIconBuilder();
}

// ---------- Команды ----------
async function resolveUser(uname) {
  const username = String(uname || "").toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(username)) throw new Error("Укажите @username (3–20 символов).");
  const link = await getDoc(doc(db, "usernames", username));
  if (!link.exists()) throw new Error("Пользователь @" + username + " не найден.");
  const uid = link.data().uid;
  const snap = await getDoc(doc(db, "users", uid));
  if (!snap.exists()) throw new Error("Профиль @" + username + " не найден.");
  const profile = { uid, ...snap.data() };
  registerProfile(profile);
  return profile;
}

function requireChat() {
  const chat = ctx.getCurrentChat ? ctx.getCurrentChat() : null;
  if (!chat || !chat.id) throw new Error("Сначала откройте чат.");
  return chat;
}

async function runCommand(raw) {
  const p = parseCommand(raw);
  switch (p.cmd) {
    case "help": return cmdHelp();
    case "clear": return termClear();
    case "info": return cmdInfo(p);
    case "online": return cmdOnline();
    case "stats": return cmdStats();
    case "ban": return cmdBan(p, true);
    case "unban": return cmdBan(p, false);
    case "mute": return cmdMute(p, true);
    case "unmute": return cmdMute(p, false);
    case "gradient-name": return cmdGradient(p);
    case "icon": return cmdIcon(p);
    case "banner": return cmdBanner(p);
    case "slowmode": return cmdSlowmode(p);
    case "lock": return cmdLock(p, true);
    case "unlock": return cmdLock(p, false);
    case "say": return cmdSay(p);
    case "purge": return cmdPurge(p);
    case "purge-user": return cmdPurgeUser(p);
    default:
      termPrint("Неизвестная команда: " + (p.cmd || "(пусто)") + ". Введите help.", "term-error");
  }
}

function cmdHelp() {
  termPrint(
`ДОСТУПНЫЕ КОМАНДЫ

help
  Справочник команд и примеры.

clear
  Очистить экран терминала.

info @username
  Карточка пользователя: uid, имя, статус бана/мута,
  градиент ника и активная статус-иконка.
  Пример: info @klickch

online
  Список всех пользователей с online == true.

stats
  Сводка: зарегистрированные ники, чаты, группы.

ban @username причина: <текст> срок: <10m|2h|7d|perm>
  Бан. Без срока — бессрочно.
  Пример: ban @troll причина:"спам и оскорбления" срок:7d

unban @username
  Досрочно снять бан.

mute @username причина: <текст> срок: <10m|2h|7d|perm>
  Мут: блокировка отправки сообщений.
  Пример: mute @flood причина:"флуд" срок:2h

unmute @username
  Досрочно снять мут.

gradient-name @username цвет: <#hex> цвет2: <#hex>
gradient-name @username off
  Переливающийся градиент ника.
  Пример: gradient-name @user цвет:#f97316 цвет2:#8b5cf6

icon @username <verified|supporter|developer|custom|off>
  Статус-иконка рядом с именем.
  verified / supporter / developer — готовые значки.
  custom — открыть конструктор 16×16 или загрузить SVG/PNG.
  off — снять иконку.
  Пример: icon @user verified

banner текст: <текст> цвет: <#hex>
banner off
  Глобальная плашка над интерфейсом у всех пользователей.
  Пример: banner текст:"Скоро обновление!" цвет:#1793d1

slowmode <10s|30s|1m|off>
  Замедленный режим в текущем чате.
  Пример: slowmode 30s

lock причина: <текст>
unlock
  Заморозить/разморозить текущий чат.

say имя: <имя> цвет: <#hex> текст: <сообщение>
  Системное выделенное сообщение в текущий чат.
  Пример: say имя:"ArchBot" цвет:#1793d1 текст:"Всем привет!"

purge <1-50>
  Удалить последние N сообщений в текущем чате.

purge-user @username <1-50>
  Удалить последние N сообщений пользователя в текущем чате.
  Пример: purge-user @troll 10

Значения с пробелами берите в кавычки: причина:"текст с пробелами".`,
    "term-pre"
  );
}

async function cmdInfo(p) {
  const uname = p.mentions[0];
  if (!uname) throw new Error("Использование: info @username");
  const profile = await resolveUser(uname);
  const banned = isActiveUntil(profile.banned, profile.banUntil);
  const muted = isActiveUntil(profile.muted, profile.muteUntil);
  const g = gradientOf(profile);
  const icon = statusIconOf(profile);
  const banText = banned
    ? (Number(profile.banUntil)
        ? "забанен до " + formatUntil(profile.banUntil) + " (осталось " + formatDuration(Number(profile.banUntil) - Date.now()) + ")"
        : "забанен бессрочно")
    : "бан не активен";
  const banReason = banned && profile.banReason ? " (" + escapeHtml(profile.banReason) + ")" : "";
  const muteText = muted
    ? (Number(profile.muteUntil)
        ? "заглушён до " + formatUntil(profile.muteUntil) + " (осталось " + formatDuration(Number(profile.muteUntil) - Date.now()) + ")"
        : "заглушён бессрочно")
    : "мут не активен";
  const muteReason = muted && profile.muteReason ? " (" + escapeHtml(profile.muteReason) + ")" : "";

  termPrintHtml(
    `<div class="term-card">
      <div class="term-card-head">${identityInlineHtml(profile, uname)}</div>
      <div class="term-row"><span>uid</span><b>${escapeHtml(profile.uid)}</b></div>
      <div class="term-row"><span>@username</span><b>@${escapeHtml(profile.username || uname)}</b></div>
      <div class="term-row"><span>Статус бана</span><b class="${banned ? "term-bad" : "term-good"}">${banText}${banReason}</b></div>
      <div class="term-row"><span>Статус мута</span><b class="${muted ? "term-bad" : "term-good"}">${muteText}${muteReason}</b></div>
      <div class="term-row"><span>Градиент</span><b>${g ? `<span class="term-color-dot" style="background:linear-gradient(90deg,${g.c1},${g.c2})"></span>${g.c1} → ${g.c2}` : "нет"}</b></div>
      <div class="term-row"><span>Иконка</span><b>${icon ? escapeHtml(icon.title || "без названия") : "нет"}</b></div>
    </div>`
  );
}

async function cmdOnline() {
  termPrint("Загрузка списка…", "term-dim");
  const snap = await getDocs(query(collection(db, "users"), where("online", "==", true)));
  const users = [];
  snap.forEach((d) => users.push({ uid: d.id, ...d.data() }));
  users.sort((a, b) => String(a.displayName || "").localeCompare(String(b.displayName || ""), "ru"));
  termPrint("Сейчас в сети: " + users.length);
  users.forEach((u) => {
    registerProfile(u);
    termPrintHtml(
      `<div class="term-online-row"><span class="term-online-dot"></span>${identityInlineHtml(u, u.username || "Пользователь")}<span class="term-dim">@${escapeHtml(u.username || "—")}</span></div>`
    );
  });
  if (!users.length) termPrint("Никого нет в сети.", "term-dim");
}

async function cmdStats() {
  termPrint("Считаем базу…", "term-dim");
  const [names, chats] = await Promise.all([
    getDocs(collection(db, "usernames")),
    getDocs(collection(db, "chats")),
  ]);
  let groups = 0;
  let dms = 0;
  chats.forEach((d) => {
    const t = d.data().type;
    if (t === "group") groups++;
    else if (t === "dm" || t === "private") dms++;
  });
  termPrint(
`Статистика ArchMessenger
  Зарегистрировано ников: ${names.size}
  Всего чатов: ${chats.size}
  Групп: ${groups}
  Личных диалогов: ${dms}`
  );
}

async function cmdBan(p, enable) {
  const uname = p.mentions[0];
  if (!uname) throw new Error(enable ? "Использование: ban @username причина: ... срок: ..." : "Использование: unban @username");
  const profile = await resolveUser(uname);
  if (!enable) {
    await updateDoc(doc(db, "users", profile.uid), {
      banned: false, banUntil: null, banReason: "",
    });
    termPrint("Бан снят с @" + uname + ".", "term-good");
    return;
  }
  const dur = parseDuration(p.fields["срок"]);
  if (!dur.valid) throw new Error("Неверный срок. Используйте 10s, 1m, 10m, 2h, 7d или perm.");
  const reason = String(p.fields["причина"] || "Не указана").slice(0, 300);
  const until = dur.permanent ? null : Date.now() + dur.ms;
  await updateDoc(doc(db, "users", profile.uid), {
    banned: true, banUntil: until, banReason: reason,
  });
  termPrint(
    "Забанен @" + uname + (until ? " до " + formatUntil(until) : " бессрочно") + ". Причина: " + reason,
    "term-good"
  );
}

async function cmdMute(p, enable) {
  const uname = p.mentions[0];
  if (!uname) throw new Error(enable ? "Использование: mute @username причина: ... срок: ..." : "Использование: unmute @username");
  const profile = await resolveUser(uname);
  if (!enable) {
    await updateDoc(doc(db, "users", profile.uid), {
      muted: false, muteUntil: null, muteReason: "",
    });
    termPrint("Мут снят с @" + uname + ".", "term-good");
    return;
  }
  const dur = parseDuration(p.fields["срок"]);
  if (!dur.valid) throw new Error("Неверный срок. Используйте 10s, 1m, 10m, 2h, 7d или perm.");
  const reason = String(p.fields["причина"] || "Не указана").slice(0, 300);
  const until = dur.permanent ? null : Date.now() + dur.ms;
  await updateDoc(doc(db, "users", profile.uid), {
    muted: true, muteUntil: until, muteReason: reason,
  });
  termPrint(
    "Заглушён @" + uname + (until ? " до " + formatUntil(until) : " бессрочно") + ". Причина: " + reason,
    "term-good"
  );
}

async function cmdGradient(p) {
  const uname = p.mentions[0];
  if (!uname) throw new Error("Использование: gradient-name @username цвет:#hex цвет2:#hex | off");
  const profile = await resolveUser(uname);
  if (p.cleaned.toLowerCase() === "off") {
    await updateDoc(doc(db, "users", profile.uid), { nameGradient: null });
    termPrint("Градиент ника снят с @" + uname + ".", "term-good");
    return;
  }
  const c1 = normalizeHex(p.fields["цвет"]);
  const c2 = normalizeHex(p.fields["цвет2"]);
  if (!c1 || !c2) throw new Error("Укажите два цвета: цвет:#hex1 цвет2:#hex2");
  await updateDoc(doc(db, "users", profile.uid), { nameGradient: { c1, c2 } });
  termPrint("Градиент для @" + uname + " обновлён: " + c1 + " → " + c2, "term-good");
}

async function cmdIcon(p) {
  const uname = p.mentions[0];
  if (!uname) throw new Error("Использование: icon @username <verified|supporter|developer|custom|off>");
  const profile = await resolveUser(uname);
  const mode = p.cleaned.toLowerCase();
  if (mode === "off") {
    await updateDoc(doc(db, "users", profile.uid), { statusIcon: null });
    termPrint("Статус-иконка снята с @" + uname + ".", "term-good");
    return;
  }
  if (mode === "custom") {
    openIconBuilder(profile);
    return;
  }
  const preset = ICON_PRESETS[mode];
  if (!preset) throw new Error("Укажите verified, supporter, developer, custom или off.");
  await updateDoc(doc(db, "users", profile.uid), {
    statusIcon: {
      dataUrl: badgeDataUrl(preset.c1, preset.c2),
      title: preset.title,
      reason: preset.reason,
      howToGet: preset.howToGet,
    },
  });
  termPrint("Иконка «" + preset.title + "» установлена для @" + uname + ".", "term-good");
}

async function cmdBanner(p) {
  if (p.cleaned.toLowerCase() === "off") {
    await setDoc(doc(db, "system", "banner"), { active: false, text: "", color: "" }, { merge: true });
    termPrint("Глобальный баннер выключен.", "term-good");
    return;
  }
  const text = String(p.fields["текст"] || "").trim();
  if (!text) throw new Error('Использование: banner текст:"..." цвет:#hex | banner off');
  const color = normalizeHex(p.fields["цвет"]) || "#1793d1";
  await setDoc(doc(db, "system", "banner"), { active: true, text: text.slice(0, 500), color }, { merge: true });
  termPrint("Баннер обновлён: " + text, "term-good");
}

async function cmdSlowmode(p) {
  const chat = requireChat();
  const arg = p.cleaned.toLowerCase();
  let seconds = 0;
  if (arg && arg !== "off" && arg !== "0") {
    const dur = parseDuration(arg);
    if (!dur.valid) throw new Error("Использование: slowmode <10s|30s|1m|off>");
    seconds = Math.round(dur.ms / 1000);
    if (seconds < 1 || seconds > 86400) throw new Error("Слишком большое значение.");
  }
  await updateDoc(doc(db, "chats", chat.id), { slowmodeSeconds: seconds });
  termPrint(
    seconds ? "Замедленный режим: " + formatDuration(seconds * 1000) + "." : "Замедленный режим выключен.",
    "term-good"
  );
}

async function cmdLock(p, lock) {
  const chat = requireChat();
  const reason = lock ? String(p.fields["причина"] || "Чат заморожен администратором").slice(0, 300) : "";
  await updateDoc(doc(db, "chats", chat.id), { locked: lock, lockReason: reason });
  termPrint(lock ? "Чат заморожен. Причина: " + reason : "Чат разморожен.", "term-good");
}

async function cmdSay(p) {
  const chat = requireChat();
  const me = ctx.getMe ? ctx.getMe() : { uid: "", name: "Администратор" };
  const name = String(p.fields["имя"] || me.name || "Администратор").slice(0, 60);
  const color = normalizeHex(p.fields["цвет"]) || "#1793d1";
  const text = String(p.fields["текст"] || "").trim();
  if (!text) throw new Error('Использование: say имя:"..." цвет:#hex текст:"..."');
  await setDoc(doc(collection(db, "chats", chat.id, "messages")), {
    chatId: chat.id,
    senderId: me.uid,
    senderName: name,
    text: text.slice(0, 4000),
    imageUrl: null,
    createdAt: serverTimestamp(),
    edited: false,
    system: true,
    systemColor: color,
  });
  await setDoc(doc(db, "chats", chat.id), {
    lastMessage: text.slice(0, 200),
    lastMessageAt: serverTimestamp(),
  }, { merge: true });
  termPrint("Системное сообщение отправлено.", "term-good");
}

async function cmdPurge(p) {
  const chat = requireChat();
  const n = Number(p.cleaned);
  if (!Number.isInteger(n) || n < 1 || n > 50) throw new Error("Использование: purge <1-50>");
  const snap = await getDocs(query(
    collection(db, "chats", chat.id, "messages"),
    orderBy("createdAt", "desc"),
    limit(n)
  ));
  let deleted = 0;
  for (const d of snap.docs) {
    await deleteDoc(d.ref);
    deleted++;
  }
  termPrint("Удалено сообщений: " + deleted + ".", "term-good");
}

async function cmdPurgeUser(p) {
  const chat = requireChat();
  const uname = p.mentions[0];
  const n = Number(p.cleaned.replace(/@[a-z0-9_]{3,20}/i, "").trim());
  if (!uname || !Number.isInteger(n) || n < 1 || n > 50) {
    throw new Error("Использование: purge-user @username <1-50>");
  }
  const profile = await resolveUser(uname);
  const snap = await getDocs(query(
    collection(db, "chats", chat.id, "messages"),
    orderBy("createdAt", "desc"),
    limit(400)
  ));
  let deleted = 0;
  for (const d of snap.docs) {
    if (deleted >= n) break;
    if (d.data().senderId === profile.uid) {
      await deleteDoc(d.ref);
      deleted++;
    }
  }
  termPrint("Удалено сообщений @" + uname + ": " + deleted + ".", "term-good");
}

// ---------- Конструктор иконки ----------
const ICON_PALETTE = [
  "#ffffff", "#0f172a", "#22c55e", "#10b981",
  "#38bdf8", "#1793d1", "#8b5cf6", "#a855f7",
  "#fde047", "#f59e0b", "#f97316", "#ef4444",
  "#e11d48", "#ec4899", "#14b8a6", "#64748b",
];

function setupIconBuilder() {
  const grid = $("icon-grid");
  if (grid && !grid.dataset.ready) {
    grid.dataset.ready = "1";
    for (let i = 0; i < 256; i++) {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "icon-cell";
      cell.dataset.index = String(i);
      cell.setAttribute("aria-label", "Пиксель " + (i + 1));
      grid.appendChild(cell);
    }
    const paint = (cell) => {
      const i = Number(cell.dataset.index);
      iconCells[i] = iconErase ? "" : iconColor;
      paintIconGrid();
    };
    grid.addEventListener("pointerdown", (e) => {
      const cell = e.target.closest(".icon-cell");
      if (!cell) return;
      e.preventDefault();
      iconDrawing = true;
      paint(cell);
    });
    grid.addEventListener("pointerover", (e) => {
      if (!iconDrawing) return;
      const cell = e.target.closest(".icon-cell");
      if (cell) paint(cell);
    });
    window.addEventListener("pointerup", () => { iconDrawing = false; });
    window.addEventListener("pointercancel", () => { iconDrawing = false; });
  }

  const palette = $("icon-palette");
  if (palette && !palette.dataset.ready) {
    palette.dataset.ready = "1";
    ICON_PALETTE.forEach((color) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "icon-color-btn";
      b.style.background = color;
      b.dataset.color = color;
      b.setAttribute("aria-label", "Цвет " + color);
      palette.appendChild(b);
    });
    palette.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-color]");
      if (!btn) return;
      iconColor = btn.dataset.color;
      iconErase = false;
      syncIconToolbar();
    });
  }

  $("icon-eraser")?.addEventListener("click", () => {
    iconErase = true;
    syncIconToolbar();
  });
  $("icon-clear")?.addEventListener("click", () => {
    iconCells = new Array(256).fill("");
    iconUploadData = "";
    paintIconGrid();
  });
  $("icon-upload-btn")?.addEventListener("click", () => $("icon-upload-input")?.click());
  $("icon-upload-input")?.addEventListener("change", onIconUpload);
  $("icon-apply")?.addEventListener("click", applyCustomIcon);
  $("icon-cancel")?.addEventListener("click", hideIconBuilder);

  syncIconToolbar();
}

function syncIconToolbar() {
  const palette = $("icon-palette");
  if (palette) {
    palette.querySelectorAll("[data-color]").forEach((b) => {
      b.classList.toggle("active", !iconErase && b.dataset.color === iconColor);
    });
  }
  $("icon-eraser")?.classList.toggle("active", iconErase);
}

function paintIconGrid() {
  const grid = $("icon-grid");
  if (!grid) return;
  grid.querySelectorAll(".icon-cell").forEach((cell) => {
    const c = iconCells[Number(cell.dataset.index)] || "";
    cell.style.background = c || "transparent";
    cell.classList.toggle("filled", !!c);
  });
  const preview = $("icon-preview");
  if (preview) {
    preview.innerHTML = iconUploadData
      ? `<img src="${escapeHtml(iconUploadData)}" width="48" height="48" alt="">`
      : iconsSvgMarkup()
        ? iconsSvgMarkup()
        : '<span class="term-dim">—</span>';
  }
}

function iconsSvgMarkup() {
  const rects = [];
  iconCells.forEach((c, i) => {
    if (!c) return;
    const x = i % 16;
    const y = Math.floor(i / 16);
    rects.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="${c}"/>`);
  });
  if (!rects.length) return "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="48" height="48" shape-rendering="crispEdges">${rects.join("")}</svg>`;
}

function openIconBuilder(profile) {
  builderTarget = profile;
  iconCells = new Array(256).fill("");
  iconUploadData = "";
  iconErase = false;
  iconColor = ICON_PALETTE[2];
  const target = $("icon-builder-target");
  if (target) target.textContent = "@" + (profile.username || profile.uid);
  const title = $("icon-title-input");
  const reason = $("icon-reason-input");
  const how = $("icon-howto-input");
  if (title) title.value = "";
  if (reason) reason.value = "";
  if (how) how.value = "";
  const up = $("icon-upload-input");
  if (up) up.value = "";
  $("admin-icon-builder")?.classList.remove("hidden");
  syncIconToolbar();
  paintIconGrid();
  setTimeout(() => title?.focus(), 40);
}

function hideIconBuilder() {
  $("admin-icon-builder")?.classList.add("hidden");
  builderTarget = null;
}

async function onIconUpload(e) {
  const file = e.target.files && e.target.files[0];
  const input = $("icon-upload-input");
  if (!file) return;
  if (file.size > 30 * 1024) {
    termPrint("Файл иконки должен быть не больше 30 КБ.", "term-error");
    if (input) input.value = "";
    return;
  }
  try {
    iconUploadData = await processAvatarFile(file);
    paintIconGrid();
    termPrint("Иконка загружена. Нажмите «Применить».", "term-dim");
  } catch (err) {
    termPrint("Ошибка иконки: " + err.message, "term-error");
  } finally {
    if (input) input.value = "";
  }
}

async function applyCustomIcon() {
  if (!builderTarget) return;
  const title = String($("icon-title-input")?.value || "").trim();
  const reason = String($("icon-reason-input")?.value || "").trim();
  const how = String($("icon-howto-input")?.value || "").trim();
  if (!title) {
    termPrint("Укажите название иконки.", "term-error");
    return;
  }
  let dataUrl = iconUploadData;
  if (!dataUrl) {
    const markup = iconsSvgMarkup();
    if (!markup) {
      termPrint("Нарисуйте хотя бы один пиксель или загрузите файл.", "term-error");
      return;
    }
    dataUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(markup);
  }
  try {
    await updateDoc(doc(db, "users", builderTarget.uid), {
      statusIcon: {
        dataUrl,
        title: title.slice(0, 80),
        reason: (reason || "Информация не указана.").slice(0, 500),
        howToGet: (how || "Информация не указана.").slice(0, 500),
      },
    });
    termPrint("Кастомная иконка установлена для @" + (builderTarget.username || builderTarget.uid) + ".", "term-good");
    hideIconBuilder();
  } catch (err) {
    termPrint("Ошибка сохранения иконки: " + err.message, "term-error");
  }
}

// Инициализируем клики по статус-иконкам для всех пользователей.
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", ensureIdentityUI);
} else {
  ensureIdentityUI();
}
