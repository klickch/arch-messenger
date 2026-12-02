import {
  auth,
  db,
  updateUserStatus,
  normalizeUsername,
  isValidUsername,
  isUsernameTaken,
  claimUsername,
  releaseUsername,
} from "./auth.js";
import { signOut, updateProfile } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";
import {
  compressImage,
  processAvatarFile,
  safeAvatarUrl,
  avatarHtml,
  setAvatarElement,
  openModal,
  closeModal,
  hideModalNow,
} from "./utils.js";
import { playNotifySound } from "./sound.js";
import { setCallPeer, startCall, endCall } from "./calls.js";
import { initGroups, openGroupInfo, closeGroupInfo } from "./groups.js";
import {
  collection,
  doc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  serverTimestamp,
  query,
  where,
  onSnapshot,
  orderBy,
  limit,
  arrayUnion,
  arrayRemove,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";

// ---------- DOM ----------
const $ = (id) => document.getElementById(id);

const appMain = $("app-main");
const viewAuth = $("view-auth");
const viewRegister = $("view-register");

const navRail = $("nav-rail");
const navAvatar = $("nav-avatar");
const navChats = $("nav-chats");
const navProfile = $("nav-profile");
const navLogout = $("nav-logout");

const panelList = $("panel-list");
const panelChat = $("panel-chat");

const formSearch = $("form-search");
const searchInput = $("search-username");
const searchStatus = $("search-status");
const usernameBanner = $("username-banner");
const btnSetUsername = $("btn-set-username");

const chatGeneral = $("chat-general");
const generalPreview = $("general-preview");
const generalTime = $("general-time");
const chatsList = $("chats-list");
const chatsEmpty = $("chats-empty");

const chatHeader = $("chat-header");
const btnBackChats = $("btn-back-to-chats");
const chatAvatar = $("chat-avatar");
const chatTitle = $("chat-title");
const chatSubtitle = $("chat-subtitle");
const chatCallActions = $("chat-call-actions");
const btnAudioCall = $("btn-audio-call");
const btnVideoCall = $("btn-video-call");
const btnGroupInfo = $("btn-group-info");

const chatMain = $("chat-main");
const messagesList = $("messages-list");
const chatPlaceholder = $("chat-placeholder");
const emptyChat = $("empty-chat");

const editBanner = $("edit-banner");
const btnCancelEdit = $("btn-cancel-edit");

const replyBanner = $("reply-banner");
const replyBannerName = $("reply-banner-name");
const replyBannerText = $("reply-banner-text");
const btnCancelReply = $("btn-cancel-reply");

const chatInputBar = $("chat-input-bar");
const messageInput = $("message-input");
const btnSend = $("btn-send");
const fileInput = $("file-input");

const profileModal = $("profile-modal");
const profileClose = $("profile-close");
const profileCancel = $("profile-cancel");
const profileSave = $("profile-save");
const profileName = $("profile-name");
const profileUsername = $("profile-username");
const profileColors = $("profile-colors");
const profileError = $("profile-error");
const profileAvatarPreview = $("profile-avatar-preview");
const btnProfileHeader = $("btn-profile-header");
const profileAvatarInput = $("profile-avatar-input");
const btnProfileUploadAvatar = $("btn-profile-upload-avatar");
const btnProfileRemoveAvatar = $("btn-profile-remove-avatar");
const profileAvatarStatus = $("profile-avatar-status");
const themePresetsEl = $("theme-presets");
const themeColorInput = $("theme-color-input");
const themeCurrentLabel = $("theme-current-label");

const msgNotice = $("msg-notice");
const noticeChat = $("notice-chat");
const toastEl = $("toast");

// ---------- Состояние ----------
let myUid = null;
let myName = "";
let myProfile = null;

let currentChatId = null;
let currentChatType = null;
let currentChatMembers = [];
let editingMessageId = null;
let replyingTo = null;
let openSeq = 0;

let msgUnsub = null;
let chatsUnsub = null;
let profileUnsub = null;
let statusInterval = null;
let typingInterval = null;
let typingTimer = null;
let typingLastSentAt = 0;
let lastMarkReadAt = 0;
let generalReady = null;
let firstChatsLoad = true;

const chatsMap = new Map();
const partnerProfiles = new Map();
const partnerSubs = new Map();
const chatLastSeen = new Map();
const messagesCache = new Map();
const seenChatIds = new Set();

const REACTIONS = ["👍", "❤️", "🔥", "😂", "😮", "😢"];

const AVATAR_COLORS = ["#1793d1", "#2b5278", "#e17076", "#7bc862", "#e5ca77", "#a695e7", "#ee7aae", "#6ec9cb"];
let pendingAvatarColor = "#1793d1";
let pendingAvatarUrl = "";
let messagesAnimated = false;
let noticeTimer = null;
let toastTimer = null;

// ---------- Оформление ----------
const THEME_KEY = "arch:theme";
const DEFAULT_THEME = "#1793d1";
const THEME_PRESETS = [
  { id: "arch", name: "Arch Blue", accent: "#1793d1" },
  { id: "emerald", name: "Emerald", accent: "#2ea043" },
  { id: "purple", name: "Purple Neon", accent: "#8b5cf6" },
  { id: "crimson", name: "Crimson", accent: "#e11d48" },
  { id: "amber", name: "Amber Gold", accent: "#f59e0b" },
  { id: "cyan", name: "Cyan", accent: "#06b6d4" },
];
let currentThemeAccent = DEFAULT_THEME;
let themeSaveTimer = null;
let themeLocalEditedAt = 0;
let profileThemeInitialized = false;

function normalizeHex(v) {
  const s = String(v || "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : "";
}

function hexToRgbTriplet(hex) {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

function hexToHsl(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return { h: h * 360, s: s * 100, l: l * 100 };
}

function hslToHex(h, s, l) {
  const hh = ((h % 360) + 360) % 360 / 360;
  const ss = Math.max(0, Math.min(100, s)) / 100;
  const ll = Math.max(0, Math.min(100, l)) / 100;
  let r;
  let g;
  let b;
  if (!ss) {
    r = g = b = ll;
  } else {
    const hue2rgb = (p, q, t) => {
      let tt = t;
      if (tt < 0) tt += 1;
      if (tt > 1) tt -= 1;
      if (tt < 1 / 6) return p + (q - p) * 6 * tt;
      if (tt < 1 / 2) return q;
      if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
      return p;
    };
    const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
    const p = 2 * ll - q;
    r = hue2rgb(p, q, hh + 1 / 3);
    g = hue2rgb(p, q, hh);
    b = hue2rgb(p, q, hh - 1 / 3);
  }
  const to = (x) => Math.round(x * 255).toString(16).padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}

function deriveTheme(accent) {
  const hsl = hexToHsl(accent);
  return {
    accent,
    hover: hslToHex(hsl.h, hsl.s, Math.max(18, hsl.l - 12)),
    bubble: hslToHex(hsl.h, Math.max(18, hsl.s * 0.5), 30),
  };
}

function applyTheme(accent) {
  const hex = normalizeHex(accent) || DEFAULT_THEME;
  const theme = deriveTheme(hex);
  currentThemeAccent = theme.accent;
  const root = document.documentElement;
  root.style.setProperty("--accent", theme.accent);
  root.style.setProperty("--accent-rgb", hexToRgbTriplet(theme.accent));
  root.style.setProperty("--accent-hover", theme.hover);
  root.style.setProperty("--accent-hover-rgb", hexToRgbTriplet(theme.hover));
  root.style.setProperty("--bubble-own", theme.bubble);
  root.style.setProperty("--bubble-own-rgb", hexToRgbTriplet(theme.bubble));
  return theme;
}

function persistTheme(accent) {
  try {
    const theme = deriveTheme(normalizeHex(accent) || DEFAULT_THEME);
    localStorage.setItem(THEME_KEY, JSON.stringify(theme));
  } catch (_) { /* приватный режим — просто не сохраняем */ }
}

function saveThemeToProfile(accent) {
  if (!myUid) return;
  if (themeSaveTimer) clearTimeout(themeSaveTimer);
  themeSaveTimer = setTimeout(() => {
    themeSaveTimer = null;
    setDoc(doc(db, "users", myUid), { themeColor: accent }, { merge: true })
      .catch(() => { /* профиль ещё не создан или нет сети */ });
  }, 350);
}

function themeName(accent) {
  const p = THEME_PRESETS.find((t) => t.accent === accent);
  return p ? p.name : "Свой цвет";
}

function updateThemeUI() {
  if (themeCurrentLabel) themeCurrentLabel.textContent = themeName(currentThemeAccent);
  if (themeColorInput && themeColorInput.value.toLowerCase() !== currentThemeAccent) {
    themeColorInput.value = currentThemeAccent;
  }
  themePresetsEl?.querySelectorAll(".theme-swatch").forEach((el) => {
    el.classList.toggle("active", el.dataset.accent === currentThemeAccent);
  });
}

function renderThemePresets() {
  if (!themePresetsEl) return;
  themePresetsEl.innerHTML = "";
  THEME_PRESETS.forEach((t) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "theme-swatch";
    b.style.background = t.accent;
    b.dataset.accent = t.accent;
    b.title = t.name;
    b.setAttribute("aria-label", "Тема " + t.name);
    b.addEventListener("click", () => {
      themeLocalEditedAt = Date.now();
      applyTheme(t.accent);
      persistTheme(t.accent);
      saveThemeToProfile(t.accent);
      updateThemeUI();
    });
    themePresetsEl.appendChild(b);
  });
  updateThemeUI();
}

function setThemeFromUser(accent) {
  const hex = normalizeHex(accent);
  if (!hex) return;
  themeLocalEditedAt = Date.now();
  applyTheme(hex);
  persistTheme(hex);
  saveThemeToProfile(hex);
  updateThemeUI();
}

function loadStoredTheme() {
  try {
    const raw = localStorage.getItem(THEME_KEY);
    if (!raw) return;
    const t = JSON.parse(raw);
    const hex = normalizeHex(t && t.accent);
    if (hex) applyTheme(hex);
  } catch (_) { /* тема по умолчанию */ }
}

loadStoredTheme();


const ICON_EDIT = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg>';
const ICON_DEL = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>';
const ICON_SMILE = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><path d="M8 14s1.5 2 4 2 4-2 4-2"></path><line x1="9" y1="9" x2="9.01" y2="9"></line><line x1="15" y1="9" x2="15.01" y2="9"></line></svg>';
const ICON_REPLY = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 17 4 12 9 7"></polyline><path d="M20 18v-2a4 4 0 0 0-4-4H4"></path></svg>';

// ---------- Утилиты ----------
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}
function avatarLetter(name) {
  return String(name || "?").trim().charAt(0).toUpperCase() || "?";
}
function colorFor(id) {
  const s = String(id || "");
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % AVATAR_COLORS.length;
  return AVATAR_COLORS[h];
}
function avatarColor(obj, id) {
  const c = obj && obj.avatarColor;
  return /^#[0-9a-fA-F]{6}$/.test(String(c || "")) ? c : colorFor(id);
}
function safeColor(c, id) {
  return /^#[0-9a-fA-F]{6}$/.test(String(c || "")) ? c : colorFor(id);
}
function toMs(v) {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  const n = typeof v === "number" ? v : Date.parse(v);
  return Number.isFinite(n) ? n : 0;
}
function safeImageUrl(u) {
  const s = String(u || "");
  return /^(data:image\/(jpeg|jpg|png|gif|webp);|https?:\/\/)/i.test(s) ? s : "";
}
function isOnline(u) {
  if (!u || !u.online) return false;
  const ls = u.lastSeen || 0;
  return !ls || Date.now() - ls < 3 * 60 * 1000;
}
function normalizeProfile(d) {
  const out = { ...d };
  out.lastSeen = d.lastSeen && d.lastSeen.toMillis
    ? d.lastSeen.toMillis()
    : (typeof d.lastSeen === "number" ? d.lastSeen : 0);
  return out;
}
function formatTime(ms) {
  return new Date(ms).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}
function formatRelative(ms) {
  if (!ms) return "не в сети";
  return "был(а) " + new Date(ms).toLocaleString("ru-RU", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });
}
function toast(title, body) {
  toastEl.innerHTML = `<div class="font-medium text-white">${escapeHtml(title)}</div><div class="text-[11px] text-tg-muted">${escapeHtml(body || "")}</div>`;
  toastEl.classList.remove("translate-y-24", "opacity-0");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add("translate-y-24", "opacity-0"), 2600);
}
function scrollToBottom() {
  setTimeout(() => { chatMain.scrollTop = chatMain.scrollHeight; }, 30);
}
function plural(n, forms) {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return forms[2];
  if (last > 1 && last < 5) return forms[1];
  if (last === 1) return forms[0];
  return forms[2];
}
function isPrivateChat(type) {
  return type === "dm" || type === "private";
}

// ---------- Авторизация ----------
window.addEventListener("arch:auth", (e) => {
  const user = e.detail.user;
  if (myUid === user.uid) return;
  myUid = user.uid;
  myName = user.displayName || "Пользователь";
  appMain.classList.remove("hidden");
  viewAuth.classList.add("hidden");
  viewRegister.classList.add("hidden");

  initProfile(user);
  startStatusHeartbeat();
  ensureGeneralChat();
  initChats();
  updateMeUI();
});

window.addEventListener("arch:unauth", () => {
  stopAllListeners();
  myUid = null;
  myProfile = null;
  generalReady = null;
  firstChatsLoad = true;
  profileThemeInitialized = false;
  themeLocalEditedAt = 0;
  chatsMap.clear();
  partnerProfiles.clear();
  chatLastSeen.clear();
  appMain.classList.add("hidden");
  viewAuth.classList.remove("hidden");
});

// ---------- Профиль ----------
function initProfile(user) {
  if (profileUnsub) profileUnsub();
  profileUnsub = onSnapshot(doc(db, "users", user.uid), (snap) => {
    if (snap.exists()) {
      myProfile = normalizeProfile(snap.data());
      myName = myProfile.displayName || user.displayName || "Пользователь";
    } else {
      myProfile = null;
      myName = user.displayName || "Пользователь";
    }
    syncProfileTheme();
    updateMeUI();
    maybeShowUsernameBanner();
  }, (err) => console.warn("profile", err));
}

// Тему храним и в localStorage (мгновенно), и в users/{uid}.themeColor
// (для других устройств). Не перетираем только что выбранный цвет, пока
// запись в Firestore ещё не дошла.
function syncProfileTheme() {
  const remote = normalizeHex(myProfile?.themeColor);
  if (!remote) return;
  const justEdited = Date.now() - themeLocalEditedAt < 4000;
  if (!profileThemeInitialized) {
    profileThemeInitialized = true;
    if (!justEdited && remote !== currentThemeAccent) {
      applyTheme(remote);
      persistTheme(remote);
    }
    updateThemeUI();
    return;
  }
  if (!justEdited && remote !== currentThemeAccent) {
    applyTheme(remote);
    persistTheme(remote);
    updateThemeUI();
  }
}

function updateMeUI() {
  const color = safeColor(myProfile?.avatarColor, myUid);
  const avatarUrl = safeAvatarUrl(myProfile?.avatarUrl);
  setAvatarElement(navAvatar, avatarUrl, myName, color);
  setAvatarElement(btnProfileHeader, avatarUrl, myName, color);
  if (profileModal && !profileModal.classList.contains("hidden")) updateProfilePreview();
  window.dispatchEvent(new CustomEvent("arch:me", {
    detail: { uid: myUid, name: myName, color, avatarUrl },
  }));
}

function maybeShowUsernameBanner() {
  const show = !!myUid && (!myProfile || !myProfile.username);
  usernameBanner.classList.toggle("hidden", !show);
}

// ---------- Heartbeat ----------
function startStatusHeartbeat() {
  if (statusInterval) clearInterval(statusInterval);
  updateUserStatus(true);
  statusInterval = setInterval(() => {
    if (myUid && document.visibilityState === "visible") updateUserStatus(true);
  }, 60000);
}

// ---------- Общий чат ----------
function ensureGeneralChat() {
  if (generalReady) return generalReady;
  generalReady = (async () => {
    const ref = doc(db, "chats", "general");
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: "general",
        type: "group",
        name: "General",
        members: [myUid],
        createdAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, { members: arrayUnion(myUid) }, { merge: true });
    }
  })().catch((err) => {
    generalReady = null;
    console.warn("general", err);
  });
  return generalReady;
}

// ---------- Список чатов ----------
function initChats() {
  if (chatsUnsub) chatsUnsub();
  const q = query(collection(db, "chats"), where("members", "array-contains", myUid));
  chatsUnsub = onSnapshot(q, (snap) => {
    chatsMap.clear();
    snap.forEach((d) => chatsMap.set(d.id, { id: d.id, ...d.data() }));
    chatsMap.forEach((c) => {
      seenChatIds.add(c.id);
      if (isPrivateChat(c.type)) {
        const other = (c.members || []).find((m) => m !== myUid);
        if (other) watchPartner(other);
      } else if (c.type === "group" && c.id !== "general") {
        (c.members || []).forEach((m) => { if (m !== myUid) watchPartner(m); });
      }
    });
    if (currentChatId && currentChatId !== "general"
        && seenChatIds.has(currentChatId) && !chatsMap.has(currentChatId)) {
      closeChatView(currentChatId);
    }
    renderChats();
    detectNewMessages();
    if (currentChatId) {
      const meta = chatsMap.get(currentChatId);
      if (meta && Array.isArray(meta.members)) currentChatMembers = meta.members;
      updateChatHeader();
      updateTypingIndicator();
      updateReadTicks();
    }
  }, (err) => console.warn("chats", err));
}

function watchPartner(uid) {
  if (!uid || uid === myUid || partnerSubs.has(uid)) return;
  const unsub = onSnapshot(doc(db, "users", uid), (snap) => {
    if (snap.exists()) partnerProfiles.set(uid, normalizeProfile(snap.data()));
    renderChats();
    if (currentChatId) {
      updateChatHeader();
      updateTypingIndicator();
    }
  }, (err) => console.warn("partner", err));
  partnerSubs.set(uid, unsub);
}

function dmId(a, b) {
  return `dm_${[a, b].sort().join("_")}`;
}

function renderChats() {
  chatsList.innerHTML = "";
  const items = [...chatsMap.values()]
    .filter((c) => c.id !== "general")
    .sort((a, b) => {
      const ta = toMs(a.lastMessageAt);
      const tb = toMs(b.lastMessageAt);
      return tb - ta;
    });

  items.forEach((c) => {
    const active = c.id === currentChatId;
    const time = toMs(c.lastMessageAt) ? formatTime(toMs(c.lastMessageAt)) : "";
    const preview = c.lastMessage || (c.type === "group" ? "Группа создана" : "Нет сообщений");
    const btn = document.createElement("button");
    btn.className = `w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors ${active ? "chat-active" : "hover:bg-tg-hover"}`;

    if (isPrivateChat(c.type)) {
      const other = (c.members || []).find((m) => m !== myUid);
      const p = partnerProfiles.get(other) || {};
      const title = p.displayName || "Пользователь";
      const uname = p.username ? "@" + p.username : "";
      const online = isOnline(p);
      const color = avatarColor(p, other);
      btn.innerHTML = `
        <div style="position:relative;flex-shrink:0">
          ${avatarHtml(p.avatarUrl, title, color, "chat-avatar-circle")}
          ${online ? '<span style="position:absolute;bottom:-2px;right:-2px;width:12px;height:12px;background:#4ade80;border:2px solid #17212b;border-radius:9999px"></span>' : ""}
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex items-baseline gap-1.5">
            <span class="font-medium text-white truncate">${escapeHtml(title)}</span>
            ${uname ? `<span class="text-[11px] text-tg-muted truncate">${escapeHtml(uname)}</span>` : ""}
          </div>
          <div class="text-xs text-tg-muted truncate">${escapeHtml(preview)}</div>
        </div>
        <div class="shrink-0 text-[10px] text-tg-muted">${time}</div>
      `;
      btn.onclick = () => openChat(c.id, "dm", c.members || []);
    } else {
      const title = c.title || "Группа";
      const count = (c.members || []).length;
      btn.innerHTML = `
        ${avatarHtml(c.avatarUrl, title, "#2b5278", "chat-avatar-circle")}
        <div class="min-w-0 flex-1">
          <div class="font-medium text-white truncate">${escapeHtml(title)}</div>
          <div class="text-xs text-tg-muted truncate">${escapeHtml(preview)}</div>
        </div>
        <div class="shrink-0 text-right">
          <div class="text-[10px] text-tg-muted">${time}</div>
          <div class="text-[10px] text-tg-muted">${count} ${escapeHtml(plural(count, ["уч.", "уч.", "уч."]))}</div>
        </div>
      `;
      btn.onclick = () => openChat(c.id, "group", c.members || []);
    }
    chatsList.appendChild(btn);
  });

  chatsEmpty.classList.toggle("hidden", items.length > 0);

  const g = chatsMap.get("general");
  if (g) {
    generalPreview.textContent = g.lastMessage || "Общий чат для всех";
    generalTime.textContent = toMs(g.lastMessageAt) ? formatTime(toMs(g.lastMessageAt)) : "";
  }
  chatGeneral.classList.toggle("chat-active", currentChatId === "general");
}

function detectNewMessages() {
  chatsMap.forEach((c) => {
    const now = toMs(c.lastMessageAt);
    const prev = chatLastSeen.get(c.id);
    if (now > 0) chatLastSeen.set(c.id, now);
    if (!firstChatsLoad && prev !== undefined && now > prev && c.id !== currentChatId) {
      let title = "Общий чат";
      if (isPrivateChat(c.type)) {
        const other = (c.members || []).find((m) => m !== myUid);
        title = partnerProfiles.get(other)?.displayName || "Пользователь";
      } else if (c.id !== "general") {
        title = c.title || "Группа";
      }
      notifyNewMessage(c.id, title, c.lastMessage || "");
    }
  });
  firstChatsLoad = false;
}

// ---------- Открытие чата ----------
async function openChat(chatId, type, members) {
  const seq = ++openSeq;
  if (chatId === "general") {
    await ensureGeneralChat();
    if (seq !== openSeq) return;
    type = "group";
    members = undefined;
  }
  currentChatId = chatId;
  currentChatType = type;
  currentChatMembers = members || [];
  const meta = chatsMap.get(chatId);
  if (meta && Array.isArray(meta.members)) currentChatMembers = meta.members;
  chatLastSeen.set(chatId, toMs(meta?.lastMessageAt) || Date.now());
  lastMarkReadAt = 0;
  endEdit(true);
  endReply();

  if (isPrivateChat(type)) {
    const other = currentChatMembers.find((m) => m !== myUid);
    if (other) watchPartner(other);
  } else if (chatId !== "general") {
    currentChatMembers.forEach((m) => { if (m !== myUid) watchPartner(m); });
  }

  if (msgUnsub) { msgUnsub(); msgUnsub = null; }
  messagesCache.clear();
  messagesAnimated = false;
  let first = true;
  const q = query(collection(db, "chats", chatId, "messages"), orderBy("createdAt", "asc"), limit(200));
  msgUnsub = onSnapshot(q, (snap) => {
    const nearBottom = chatMain.scrollHeight - chatMain.scrollTop - chatMain.clientHeight < 160;
    renderMessages(snap, first || nearBottom);
    if (!first) {
      snap.docChanges().forEach((ch) => {
        if (ch.type === "added" && document.hidden) {
          const m = ch.doc.data();
          if (m.senderId !== myUid) playNotifySound();
        }
      });
    }
    first = false;
    if (!document.hidden) markRead(chatId);
  }, (err) => {
    console.warn("messages", err);
    if (err && err.code === "permission-denied") {
      closeChatView(chatId);
      return;
    }
    toast("Ошибка", "Не удалось загрузить сообщения");
  });

  chatHeader.classList.remove("hidden");
  chatInputBar.classList.remove("hidden");
  chatPlaceholder.classList.add("hidden");
  updateChatHeader();
  startTypingRefresh();
  markRead(chatId);
  renderChats();
  if (window.innerWidth < 768) setMobileChatMode(true);
  scrollToBottom();
  setTimeout(() => messageInput.focus(), 50);
}

function updateChatHeader() {
  if (!currentChatId) return;
  const meta = chatsMap.get(currentChatId) || {};

  if (currentChatId === "general") {
    setAvatarElement(chatAvatar, "", "#", "#2b5278");
    chatTitle.textContent = "General";
    chatSubtitle.textContent = "Общий чат";
    chatCallActions.classList.add("hidden");
    btnGroupInfo.classList.add("hidden");
    setCallPeer(null);
    updateTypingIndicator();
    return;
  }

  if (currentChatType === "group") {
    const title = meta.title || "Группа";
    const count = (meta.members || currentChatMembers || []).length;
    setAvatarElement(chatAvatar, meta.avatarUrl, title, "#2b5278");
    chatTitle.textContent = title;
    chatSubtitle.textContent = count + " " + plural(count, ["участник", "участника", "участников"]);
    chatCallActions.classList.add("hidden");
    btnGroupInfo.classList.remove("hidden");
    setCallPeer(null);
    updateTypingIndicator();
    return;
  }

  const other = currentChatMembers.find((m) => m !== myUid);
  const p = partnerProfiles.get(other) || {};
  const name = p.displayName || "Пользователь";
  const uname = p.username ? "@" + p.username : "";
  const status = isOnline(p) ? "в сети" : formatRelative(p.lastSeen);
  setAvatarElement(chatAvatar, p.avatarUrl, name, avatarColor(p, other));
  chatTitle.textContent = name;
  chatSubtitle.textContent = [uname, status].filter(Boolean).join(" · ");
  chatCallActions.classList.remove("hidden");
  btnGroupInfo.classList.add("hidden");
  if (other) setCallPeer({ uid: other, name, color: avatarColor(p, other), avatarUrl: p.avatarUrl });
  updateTypingIndicator();
}

function setChatBaseSubtitle() {
  if (!currentChatId) return;
  if (currentChatId === "general") {
    chatSubtitle.textContent = "Общий чат";
    return;
  }
  if (currentChatType === "group") {
    const meta = chatsMap.get(currentChatId) || {};
    const count = (meta.members || currentChatMembers || []).length;
    chatSubtitle.textContent = count + " " + plural(count, ["участник", "участника", "участников"]);
    return;
  }
  const other = currentChatMembers.find((m) => m !== myUid);
  const p = partnerProfiles.get(other) || {};
  const uname = p.username ? "@" + p.username : "";
  const status = isOnline(p) ? "в сети" : formatRelative(p.lastSeen);
  chatSubtitle.textContent = [uname, status].filter(Boolean).join(" · ");
}

function updateTypingIndicator() {
  if (!currentChatId) return;
  const meta = chatsMap.get(currentChatId) || {};
  const typing = meta.typing && typeof meta.typing === "object" ? meta.typing : {};
  const now = Date.now();
  const active = Object.entries(typing).filter(([uid, v]) => {
    if (uid === myUid) return false;
    const ts = toMs(v);
    return ts > 0 && now - ts < 4000;
  });
  if (!active.length) {
    setChatBaseSubtitle();
    return;
  }
  const names = active.map(([uid]) => {
    const p = partnerProfiles.get(uid);
    if (p?.username) return "@" + p.username;
    return p?.displayName || "";
  }).filter(Boolean);

  if (names.length === 1) {
    chatSubtitle.textContent = names[0] + " печатает...";
  } else if (names.length > 1) {
    chatSubtitle.textContent = names.length + " " + plural(names.length, ["человек", "человека", "человек"]) + " печатают...";
  } else {
    chatSubtitle.textContent = "Кто-то печатает...";
  }
}

function startTypingRefresh() {
  stopTypingRefresh();
  typingInterval = setInterval(() => {
    if (currentChatId) updateTypingIndicator();
  }, 1000);
}

function stopTypingRefresh() {
  if (typingInterval) {
    clearInterval(typingInterval);
    typingInterval = null;
  }
  if (typingTimer) {
    clearTimeout(typingTimer);
    typingTimer = null;
  }
}

function notifyTyping() {
  if (!currentChatId || !myUid) return;
  if (typingTimer) clearTimeout(typingTimer);
  const delay = Math.max(0, 2000 - (Date.now() - typingLastSentAt));
  typingTimer = setTimeout(() => {
    typingTimer = null;
    if (!currentChatId) return;
    typingLastSentAt = Date.now();
    setDoc(doc(db, "chats", currentChatId), {
      typing: { [myUid]: serverTimestamp() },
    }, { merge: true }).catch(() => {});
  }, delay);
}

function clearTyping() {
  if (!currentChatId || !myUid) return;
  if (typingTimer) {
    clearTimeout(typingTimer);
    typingTimer = null;
  }
  setDoc(doc(db, "chats", currentChatId), {
    typing: { [myUid]: 0 },
  }, { merge: true }).catch(() => {});
}

async function markRead(chatId = currentChatId) {
  if (!chatId || !myUid) return;
  const now = Date.now();
  if (now - lastMarkReadAt < 1200) return;
  lastMarkReadAt = now;
  try {
    await setDoc(doc(db, "chats", chatId), {
      lastRead: { [myUid]: now },
    }, { merge: true });
  } catch (_) { /* правила могут отклонить — не критично */ }
}

function updateReadTicks() {
  if (!currentChatId) return;
  const meta = chatsMap.get(currentChatId) || {};
  const members = meta.members || currentChatMembers || [];
  const others = members.filter((u) => u !== myUid);
  const lastRead = meta.lastRead && typeof meta.lastRead === "object" ? meta.lastRead : {};
  let maxRead = 0;
  others.forEach((u) => { maxRead = Math.max(maxRead, toMs(lastRead[u])); });

  messagesList.querySelectorAll('.msg-row[data-mine="1"]').forEach((row) => {
    const tick = row.querySelector(".msg-tick");
    if (!tick) return;
    const created = Number(row.dataset.createdAt || 0);
    const read = created > 0 && maxRead >= created;
    tick.classList.toggle("read", read);
    tick.textContent = read ? "✓✓" : "✓";
  });
}

// ---------- Закрытие чата ----------
function closeChatView(chatId) {
  if (currentChatId !== chatId) return;
  if (window.innerWidth < 768) {
    setMobileChatMode(false);
    return;
  }
  if (msgUnsub) { msgUnsub(); msgUnsub = null; }
  currentChatId = null;
  currentChatType = null;
  currentChatMembers = [];
  stopTypingRefresh();
  closeGroupInfo();
  endEdit(true);
  endReply();
  chatHeader.classList.add("hidden");
  chatInputBar.classList.add("hidden");
  chatPlaceholder.classList.remove("hidden");
  emptyChat.classList.add("hidden");
  chatCallActions.classList.add("hidden");
  btnGroupInfo.classList.add("hidden");
  setCallPeer(null);
  messagesList.innerHTML = "";
  messagesCache.clear();
  renderChats();
}

// ---------- Мобильная навигация ----------
function setMobileChatMode(inChat) {
  if (window.innerWidth >= 768) return;
  if (inChat) {
    panelList.classList.add("hidden");
    panelChat.classList.remove("hidden");
    navRail.classList.add("hidden");
  } else {
    openSeq++;
    panelList.classList.remove("hidden");
    panelChat.classList.add("hidden");
    navRail.classList.remove("hidden");
    if (msgUnsub) { msgUnsub(); msgUnsub = null; }
    currentChatId = null;
    chatHeader.classList.add("hidden");
    chatInputBar.classList.add("hidden");
    chatPlaceholder.classList.remove("hidden");
    editBanner.classList.add("hidden");
    emptyChat.classList.add("hidden");
    chatCallActions.classList.add("hidden");
    btnGroupInfo.classList.add("hidden");
    setCallPeer(null);
    editingMessageId = null;
    endReply();
    stopTypingRefresh();
    messagesCache.clear();
    messagesList.innerHTML = "";
    renderChats();
  }
}

// ---------- Сообщения ----------
function reactionsHtml(reactions) {
  if (!reactions || typeof reactions !== "object") return "";
  const chips = [];
  REACTIONS.forEach((emoji) => {
    const arr = Array.isArray(reactions[emoji]) ? reactions[emoji] : [];
    if (!arr.length) return;
    const mine = arr.includes(myUid);
    chips.push(
      `<button type="button" class="reaction-chip${mine ? " mine" : ""}" data-emoji="${emoji}" aria-pressed="${mine}" title="Реакция ${emoji}">` +
      `<span>${emoji}</span><span class="reaction-count">${arr.length}</span></button>`
    );
  });
  return chips.length ? `<div class="msg-reactions">${chips.join("")}</div>` : "";
}

function pickerHtml(mine) {
  return `<div class="reaction-picker ${mine ? "picker-right" : "picker-left"}">` +
    REACTIONS.map((emoji) =>
      `<button type="button" class="reaction-pick" data-emoji="${emoji}" title="${emoji}" aria-label="Реакция ${emoji}">${emoji}</button>`
    ).join("") +
    `</div>`;
}

function quoteHtml(m) {
  const r = m && m.replyTo;
  if (!r || !r.messageId) return "";
  return `<button type="button" class="msg-quote" data-target="${escapeHtml(r.messageId)}">
    <span class="msg-quote-author">${escapeHtml(r.senderName || "Сообщение")}</span>
    <span class="msg-quote-text">${escapeHtml(r.textPreview || "Вложение")}</span>
  </button>`;
}

function closePickers(exceptRow) {
  document.querySelectorAll(".msg-row.picker-open, .msg-row.actions-open").forEach((r) => {
    if (r !== exceptRow) r.classList.remove("picker-open", "actions-open");
  });
}

// Если панель реакций не помещается над сообщением — показываем её снизу.
function positionPicker(row) {
  const picker = row.querySelector(".reaction-picker");
  if (!picker) return;
  picker.classList.remove("picker-below");
  const rect = picker.getBoundingClientRect();
  const topLimit = chatMain.getBoundingClientRect().top + 4;
  if (rect.top < topLimit) picker.classList.add("picker-below");
}

function renderMessages(snap, shouldScroll = true) {
  const prevIds = new Set(messagesCache.keys());
  const animateNew = messagesAnimated;
  messagesCache.clear();
  messagesList.innerHTML = "";
  let hasAny = false;

  snap.forEach((d) => {
    const m = d.data();
    const id = d.id;
    messagesCache.set(id, m);
    const mine = m.senderId === myUid;
    const time = toMs(m.createdAt) ? formatTime(toMs(m.createdAt)) : "";
    const edited = m.edited ? '<span class="msg-edited">ред.</span>' : "";

    const imgUrl = safeImageUrl(m.imageUrl);
    const content = imgUrl
      ? `<a href="${escapeHtml(imgUrl)}" target="_blank" rel="noopener noreferrer" class="block rounded-lg overflow-hidden border border-white/10"><img src="${escapeHtml(imgUrl)}" class="block max-h-60 w-auto object-cover" loading="lazy" alt="Изображение"></a>`
      : `<div class="whitespace-pre-wrap break-words">${escapeHtml(m.text || "")}</div>`;

    const tick = mine ? '<span class="msg-tick">✓</span>' : "";
    const bubble = `
      <div class="msg-bubble ${mine ? "msg-out" : "msg-in"}">
        ${quoteHtml(m)}
        ${content}
        ${reactionsHtml(m.reactions)}
        <div class="msg-meta">${edited}<span>${time}</span>${tick}</div>
      </div>`;

    const actions = `
      <div class="msg-actions">
        <button type="button" class="msg-act-btn act-reply" title="Ответить" aria-label="Ответить">${ICON_REPLY}<span class="msg-act-label">Ответить</span></button>
        <button type="button" class="msg-act-btn act-react" title="Поставить реакцию" aria-label="Поставить реакцию">${ICON_SMILE}</button>
        ${mine && !imgUrl ? `<button type="button" class="msg-act-btn act-edit" title="Изменить" aria-label="Изменить">${ICON_EDIT}<span class="msg-act-label">Изменить</span></button>` : ""}
        ${mine ? `<button type="button" class="msg-act-btn danger act-del" title="Удалить" aria-label="Удалить">${ICON_DEL}<span class="msg-act-label">Удалить</span></button>` : ""}
      </div>`;

    const picker = pickerHtml(mine);

    const row = document.createElement("div");
    row.className = `msg-row flex items-end gap-2 ${mine ? "justify-end" : "justify-start"}`;
    row.dataset.id = id;
    row.dataset.mine = mine ? "1" : "0";
    row.dataset.createdAt = String(toMs(m.createdAt));

    if (mine) {
      const meColor = safeColor(myProfile?.avatarColor, myUid);
      row.innerHTML = `
        ${actions}
        <div class="msg-wrap max-w-[75%] md:max-w-[70%]">${picker}${bubble}</div>
        ${avatarHtml(myProfile?.avatarUrl, myName, meColor, "msg-avatar")}`;
    } else {
      const senderProfile = partnerProfiles.get(m.senderId) || {};
      const otherColor = avatarColor(senderProfile, m.senderId);
      const nameLine = currentChatType === "group"
        ? `<div class="text-[11px] font-medium mb-0.5" style="color:${otherColor}">${escapeHtml(m.senderName || "Пользователь")}</div>`
        : "";
      row.innerHTML = `
        ${avatarHtml(senderProfile.avatarUrl, m.senderName, otherColor, "msg-avatar")}
        <div class="msg-wrap max-w-[75%] md:max-w-[70%]">${picker}${nameLine}${bubble}</div>`;
    }

    if (!prevIds.has(id) && animateNew) row.classList.add("msg-enter");
    messagesList.appendChild(row);
    hasAny = true;

    row.querySelector(".act-edit")?.addEventListener("click", (e) => {
      e.stopPropagation();
      startEdit(id, m.text || "");
      closePickers();
    });
    row.querySelector(".act-del")?.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteMessage(id);
      closePickers();
    });
    row.querySelector(".act-reply")?.addEventListener("click", (e) => {
      e.stopPropagation();
      startReply(id);
    });
    row.querySelectorAll(".msg-quote").forEach((q) => {
      q.addEventListener("click", (e) => {
        e.stopPropagation();
        jumpToMessage(q.dataset.target);
      });
    });
    row.querySelector(".act-react")?.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = row.classList.toggle("picker-open");
      row.classList.toggle("actions-open", open);
      if (open) {
        closePickers(row);
        positionPicker(row);
      }
    });

    row.querySelectorAll(".reaction-pick").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleReaction(id, btn.dataset.emoji);
        row.classList.remove("picker-open", "actions-open");
      });
    });
    row.querySelectorAll(".reaction-chip").forEach((chip) => {
      chip.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleReaction(id, chip.dataset.emoji);
      });
    });

    row.querySelector(".msg-bubble")?.addEventListener("click", (e) => {
      if (window.innerWidth >= 768) return;
      e.stopPropagation();
      const open = row.classList.toggle("picker-open");
      row.classList.toggle("actions-open", open);
      if (open) {
        closePickers(row);
        positionPicker(row);
      }
    });
    row.querySelector(".msg-bubble")?.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      row.classList.add("picker-open", "actions-open");
      closePickers(row);
      positionPicker(row);
    });
  });

  if (hasAny) emptyChat.classList.add("hidden");
  else if (currentChatId) emptyChat.classList.remove("hidden");
  else emptyChat.classList.add("hidden");

  if (currentChatId && shouldScroll) scrollToBottom();
  updateReadTicks();
  messagesAnimated = true;
}

async function toggleReaction(messageId, emoji) {
  if (!currentChatId || !myUid || !emoji) return;
  const data = messagesCache.get(messageId) || {};
  const arr = Array.isArray(data.reactions?.[emoji]) ? data.reactions[emoji] : [];
  const has = arr.includes(myUid);
  try {
    await updateDoc(doc(db, "chats", currentChatId, "messages", messageId), {
      [`reactions.${emoji}`]: has ? arrayRemove(myUid) : arrayUnion(myUid),
    });
    // Локально обновляем кэш, чтобы быстрые повторные клики не «залипали»
    // до прихода следующего снапшота.
    if (!data.reactions || typeof data.reactions !== "object") data.reactions = {};
    data.reactions[emoji] = has ? arr.filter((u) => u !== myUid) : [...arr, myUid];
  } catch (err) {
    toast("Ошибка реакции", err.message);
  }
}

// ---------- Ответы ----------
function startReply(messageId) {
  const m = messagesCache.get(messageId);
  if (!m) return;
  if (editingMessageId) endEdit(true);
  replyingTo = {
    messageId,
    senderName: m.senderId === myUid ? myName : (m.senderName || "Пользователь"),
    textPreview: m.imageUrl ? "📷 Изображение" : String(m.text || "").slice(0, 140),
  };
  replyBannerName.textContent = replyingTo.senderName;
  replyBannerText.textContent = replyingTo.textPreview || "Сообщение";
  replyBanner.classList.remove("hidden");
  closePickers();
  messageInput.focus();
}

function endReply() {
  replyingTo = null;
  replyBanner.classList.add("hidden");
  if (replyBannerName) replyBannerName.textContent = "";
  if (replyBannerText) replyBannerText.textContent = "";
}

function jumpToMessage(messageId) {
  if (!messageId) return;
  const target = [...messagesList.querySelectorAll(".msg-row")].find((r) => r.dataset.id === messageId);
  if (!target) {
    toast("Ответ", "Оригинальное сообщение не найдено");
    return;
  }
  target.scrollIntoView({ behavior: "smooth", block: "center" });
  target.classList.remove("msg-flash");
  void target.offsetWidth;
  target.classList.add("msg-flash");
  setTimeout(() => target.classList.remove("msg-flash"), 1500);
}

// ---------- Отправка / редактирование / удаление ----------
async function handleSend() {
  if (!currentChatId) return;
  const text = messageInput.value.trim();

  if (editingMessageId) {
    if (!text) return;
    const id = editingMessageId;
    try {
      await updateDoc(doc(db, "chats", currentChatId, "messages", id), {
        text,
        edited: true,
        editedAt: serverTimestamp(),
      });
      endEdit(true);
    } catch (err) {
      toast("Ошибка", err.message);
    }
    return;
  }

  if (!text) return;
  await sendMessage(text, null);
}

async function sendMessage(text, imageUrl) {
  if (!currentChatId) return;
  const reply = replyingTo ? { ...replyingTo } : null;
  try {
    const payload = {
      chatId: currentChatId,
      senderId: myUid,
      senderName: myName,
      text: text || "",
      imageUrl: imageUrl || null,
      createdAt: serverTimestamp(),
      edited: false,
    };
    if (reply) payload.replyTo = reply;
    await addDoc(collection(db, "chats", currentChatId, "messages"), payload);
    await setDoc(doc(db, "chats", currentChatId), {
      lastMessage: text || (imageUrl ? "Изображение" : ""),
      lastMessageAt: serverTimestamp(),
    }, { merge: true });
    clearTyping();
    endReply();
    messageInput.value = "";
    btnSend.disabled = true;
  } catch (err) {
    toast("Ошибка отправки", err.message);
  }
}

function startEdit(id, text) {
  editingMessageId = id;
  endReply();
  messageInput.value = text;
  btnSend.textContent = "Сохранить";
  btnSend.disabled = !text.trim();
  editBanner.classList.remove("hidden");
  messageInput.focus();
}

function endEdit(clearInput = true) {
  editingMessageId = null;
  editBanner.classList.add("hidden");
  btnSend.textContent = "Отправить";
  if (clearInput) messageInput.value = "";
  btnSend.disabled = !messageInput.value.trim();
}

async function deleteMessage(id) {
  if (!confirm("Удалить это сообщение?")) return;
  try {
    await deleteDoc(doc(db, "chats", currentChatId, "messages", id));
    if (editingMessageId === id) endEdit(true);
  } catch (err) {
    toast("Ошибка", err.message);
  }
}

async function handleFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  if (!file.type || !file.type.startsWith("image/")) {
    toast("Ошибка", "Выберите изображение");
    return;
  }
  if (!currentChatId) { fileInput.value = ""; return; }
  btnSend.disabled = true;
  try {
    const base64 = await compressImage(file, { maxWidth: 800, quality: 0.7 });
    await sendMessage(null, base64);
  } catch (err) {
    toast("Ошибка изображения", err.message);
  } finally {
    fileInput.value = "";
    btnSend.disabled = !messageInput.value.trim();
  }
}

// ---------- Поиск по @username ----------
function setSearchStatus(text, isError = false) {
  searchStatus.textContent = text;
  searchStatus.classList.remove("hidden");
  searchStatus.classList.toggle("text-red-400", isError);
  searchStatus.classList.toggle("text-tg-muted", !isError);
}

async function handleSearch(e) {
  if (e) e.preventDefault();
  const uname = normalizeUsername(searchInput.value);
  if (!isValidUsername(uname)) {
    setSearchStatus("Введите @username: 3–20 символов (a-z, 0-9, _)", true);
    return;
  }
  setSearchStatus("Поиск…");
  try {
    const link = await getDoc(doc(db, "usernames", uname));
    if (!link.exists()) {
      setSearchStatus("Пользователь @" + uname + " не найден", true);
      return;
    }
    const uid = link.data().uid;
    if (uid === myUid) {
      setSearchStatus("Это ваш собственный юзернейм", true);
      return;
    }
    const us = await getDoc(doc(db, "users", uid));
    if (!us.exists()) {
      setSearchStatus("Пользователь @" + uname + " не найден", true);
      return;
    }
    partnerProfiles.set(uid, normalizeProfile(us.data()));
    searchStatus.classList.add("hidden");
    searchInput.value = "";
    await openDM(uid);
  } catch (err) {
    console.error(err);
    setSearchStatus("Ошибка поиска: " + err.message, true);
  }
}

async function openDM(uid) {
  if (!uid || uid === myUid) return;
  const seq = ++openSeq;
  const id = dmId(myUid, uid);
  const ref = doc(db, "chats", id);
  const existing = await getDoc(ref);
  if (seq !== openSeq) return;
  if (!existing.exists()) {
    await setDoc(ref, {
      id,
      type: "dm",
      members: [myUid, uid],
      createdAt: serverTimestamp(),
    });
    if (seq !== openSeq) return;
  }
  watchPartner(uid);
  await openChat(id, "dm", [myUid, uid]);
}

// ---------- Профиль: модалка ----------
function openProfile() {
  if (!myUid) return;
  profileError.classList.add("hidden");
  profileName.value = myProfile?.displayName || myName || "";
  profileUsername.value = myProfile?.username || "";
  pendingAvatarColor = safeColor(myProfile?.avatarColor, myUid);
  pendingAvatarUrl = safeAvatarUrl(myProfile?.avatarUrl);
  showAvatarStatus(profileAvatarStatus, "");
  renderColorSwatches();
  renderThemePresets();
  updateProfilePreview();
  openModal(profileModal);
  setTimeout(() => profileName.focus(), 50);
}

function closeProfile() {
  closeModal(profileModal);
}

function showAvatarStatus(el, text, isError = false) {
  if (!el) return;
  el.textContent = text || "";
  el.classList.toggle("hidden", !text);
  el.classList.toggle("text-red-400", !!isError);
  el.classList.toggle("text-emerald-400", !!text && !isError);
}

function renderColorSwatches() {
  profileColors.innerHTML = "";
  AVATAR_COLORS.forEach((c) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "color-swatch";
    b.style.background = c;
    b.style.border = c === pendingAvatarColor ? "2px solid #ffffff" : "2px solid transparent";
    b.onclick = () => {
      pendingAvatarColor = c;
      renderColorSwatches();
      updateProfilePreview();
    };
    profileColors.appendChild(b);
  });
}

function updateProfilePreview() {
  setAvatarElement(
    profileAvatarPreview,
    pendingAvatarUrl,
    profileName.value || myName,
    pendingAvatarColor
  );
}

async function onProfileAvatarFile(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  showAvatarStatus(profileAvatarStatus, "Обработка…");
  try {
    pendingAvatarUrl = await processAvatarFile(file);
    updateProfilePreview();
    showAvatarStatus(profileAvatarStatus, "Готово — нажмите «Сохранить»");
  } catch (err) {
    showAvatarStatus(profileAvatarStatus, err.message, true);
  } finally {
    if (profileAvatarInput) profileAvatarInput.value = "";
  }
}

function removeProfileAvatar() {
  pendingAvatarUrl = "";
  updateProfilePreview();
  showAvatarStatus(profileAvatarStatus, "Аватарка удалена — нажмите «Сохранить»");
}

async function saveProfile() {
  profileError.classList.add("hidden");
  const name = profileName.value.trim();
  const uname = normalizeUsername(profileUsername.value);

  if (!name) {
    profileError.textContent = "Введите отображаемое имя.";
    profileError.classList.remove("hidden");
    return;
  }
  if (!isValidUsername(uname)) {
    profileError.textContent = "Юзернейм: 3–20 символов, только a-z, 0-9, _";
    profileError.classList.remove("hidden");
    return;
  }

  const prevUsername = myProfile?.username || null;
  const usernameChanged = uname !== prevUsername;
  let claimedNew = false;

  try {
    if (usernameChanged) {
      if (await isUsernameTaken(uname, myUid)) {
        profileError.textContent = "Этот юзернейм уже занят.";
        profileError.classList.remove("hidden");
        return;
      }
      try {
        await claimUsername(uname, myUid);
        claimedNew = true;
      } catch (claimErr) {
        const takenNow = await isUsernameTaken(uname, myUid).catch(() => false);
        profileError.textContent = takenNow
          ? "Этот юзернейм уже занят."
          : "Не удалось сохранить юзернейм: " + claimErr.message;
        profileError.classList.remove("hidden");
        return;
      }
    }

    try {
      await setDoc(doc(db, "users", myUid), {
        displayName: name,
        username: uname,
        avatarColor: pendingAvatarColor,
        avatarUrl: pendingAvatarUrl || "",
        themeColor: currentThemeAccent,
      }, { merge: true });
    } catch (err) {
      if (claimedNew) await releaseUsername(uname, myUid).catch(() => {});
      throw err;
    }

    if (claimedNew && prevUsername) {
      await releaseUsername(prevUsername, myUid).catch(() => {});
    }

    try {
      await updateProfile(auth.currentUser, { displayName: name });
    } catch (_) { /* ignore */ }

    myName = name;
    updateMeUI();
    closeProfile();
    toast("Профиль", "Изменения сохранены");
  } catch (err) {
    profileError.textContent = "Ошибка: " + err.message;
    profileError.classList.remove("hidden");
  }
}

// ---------- Уведомления ----------
function notifyNewMessage(chatId, name, preview) {
  const p = String(preview || "");
  msgNotice.dataset.chatId = chatId;
  noticeChat.textContent = name + (p ? ` — ${p.length > 30 ? p.slice(0, 30) + "…" : p}` : "");
  msgNotice.classList.remove("opacity-0", "pointer-events-none");
  playNotifySound();
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => msgNotice.classList.add("opacity-0", "pointer-events-none"), 6000);
}

function handleNoticeClick() {
  const id = msgNotice.dataset.chatId;
  const c = chatsMap.get(id);
  if (c) {
    if (c.id === "general") openChat("general", "group");
    else openChat(c.id, isPrivateChat(c.type) ? "dm" : "group", c.members || []);
  }
  msgNotice.classList.add("opacity-0", "pointer-events-none");
}

// ---------- Выход ----------
async function logout() {
  try { await endCall(); } catch (_) { /* ignore */ }
  await updateUserStatus(false);
  await signOut(auth);
}

// ---------- Очистка ----------
function resetUI() {
  chatHeader.classList.add("hidden");
  chatInputBar.classList.add("hidden");
  chatPlaceholder.classList.remove("hidden");
  emptyChat.classList.add("hidden");
  editBanner.classList.add("hidden");
  replyBanner.classList.add("hidden");
  chatCallActions.classList.add("hidden");
  btnGroupInfo.classList.add("hidden");
  setCallPeer(null);
  editingMessageId = null;
  replyingTo = null;
  stopTypingRefresh();
  closeGroupInfo();
  messagesCache.clear();
  messageInput.value = "";
  btnSend.textContent = "Отправить";
  btnSend.disabled = true;
  hideModalNow(profileModal);
  usernameBanner.classList.add("hidden");
  searchStatus.classList.add("hidden");
  searchInput.value = "";
  generalPreview.textContent = "Общий чат для всех";
  generalTime.textContent = "";
  msgNotice.classList.add("opacity-0", "pointer-events-none");
  // Возвращаем мобильный режим «список чатов»
  panelList.classList.remove("hidden");
  panelChat.classList.add("hidden");
  navRail.classList.remove("hidden");
}

function stopAllListeners() {
  openSeq++;
  if (msgUnsub) { msgUnsub(); msgUnsub = null; }
  if (chatsUnsub) { chatsUnsub(); chatsUnsub = null; }
  if (profileUnsub) { profileUnsub(); profileUnsub = null; }
  partnerSubs.forEach((u) => u());
  partnerSubs.clear();
  if (statusInterval) { clearInterval(statusInterval); statusInterval = null; }
  stopTypingRefresh();
  closeGroupInfo();
  endReply();
  messagesList.innerHTML = "";
  chatsList.innerHTML = "";
  seenChatIds.clear();
  currentChatId = null;
  currentChatType = null;
  currentChatMembers = [];
  resetUI();
}

// ---------- Слушатели ----------
btnSend.addEventListener("click", handleSend);
messageInput.addEventListener("input", () => {
  btnSend.disabled = !messageInput.value.trim();
  if (messageInput.value.trim()) notifyTyping();
});
messageInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    handleSend();
  }
});
fileInput.addEventListener("change", handleFile);
btnCancelEdit.addEventListener("click", () => endEdit(true));
btnCancelReply.addEventListener("click", endReply);

formSearch.addEventListener("submit", handleSearch);
chatGeneral.addEventListener("click", () => openChat("general", "group"));
btnBackChats.addEventListener("click", () => setMobileChatMode(false));
navChats.addEventListener("click", () => {
  setMobileChatMode(false);
  if (window.innerWidth >= 768) searchInput.focus();
});

navProfile.addEventListener("click", openProfile);
navAvatar.addEventListener("click", openProfile);
btnProfileHeader.addEventListener("click", openProfile);
btnSetUsername.addEventListener("click", openProfile);
navLogout.addEventListener("click", logout);

btnAudioCall.addEventListener("click", () => startCall(false));
btnVideoCall.addEventListener("click", () => startCall(true));
btnGroupInfo.addEventListener("click", () => {
  if (currentChatId && currentChatId !== "general") openGroupInfo(currentChatId);
});

window.addEventListener("arch:toast", (e) => {
  const detail = e.detail || {};
  toast(detail.title || "Звонок", detail.body || "");
});

document.addEventListener("click", () => closePickers());

profileClose.addEventListener("click", closeProfile);
profileCancel.addEventListener("click", closeProfile);
profileSave.addEventListener("click", saveProfile);
profileModal.addEventListener("click", (e) => {
  if (e.target === profileModal) closeProfile();
});
profileName.addEventListener("input", updateProfilePreview);
profileUsername.addEventListener("input", () => {
  profileUsername.value = normalizeUsername(profileUsername.value);
  updateProfilePreview();
});
btnProfileUploadAvatar?.addEventListener("click", () => profileAvatarInput?.click());
profileAvatarInput?.addEventListener("change", onProfileAvatarFile);
btnProfileRemoveAvatar?.addEventListener("click", removeProfileAvatar);
themeColorInput?.addEventListener("input", (e) => setThemeFromUser(e.target.value));
themeColorInput?.addEventListener("change", (e) => setThemeFromUser(e.target.value));

msgNotice.addEventListener("click", handleNoticeClick);

window.addEventListener("resize", () => {
  if (window.innerWidth >= 768) {
    navRail.classList.remove("hidden");
    panelList.classList.remove("hidden");
    panelChat.classList.remove("hidden");
    if (!currentChatId) {
      chatHeader.classList.add("hidden");
      chatInputBar.classList.add("hidden");
      chatPlaceholder.classList.remove("hidden");
    }
  } else {
    if (currentChatId) {
      panelList.classList.add("hidden");
      panelChat.classList.remove("hidden");
      navRail.classList.add("hidden");
    } else {
      panelList.classList.remove("hidden");
      panelChat.classList.add("hidden");
      navRail.classList.remove("hidden");
    }
  }
});

initGroups({
  onCreated: (chatId, members, title) => {
    if (!chatsMap.has(chatId)) {
      chatsMap.set(chatId, {
        id: chatId,
        type: "group",
        title: title || "Группа",
        ownerId: myUid,
        members: members || [myUid],
      });
      renderChats();
    }
    openChat(chatId, "group", members || []);
  },
  onExit: (chatId) => {
    closeChatView(chatId);
  },
  toast: (title, body) => toast(title, body),
});

// Страховка: если Firebase восстановил сессию раньше, чем app.js
// успел подписаться на arch:auth, инициализируемся вручную.
// Повторное событие с тем же uid отсекается guard-ом выше.
if (auth.currentUser) {
  window.dispatchEvent(
    new CustomEvent("arch:auth", { detail: { user: auth.currentUser } })
  );
}
