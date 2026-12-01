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
import { compressImage } from "./utils.js";
import { playNotifySound } from "./sound.js";
import { setCallPeer, startCall, endCall } from "./calls.js";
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

const chatMain = $("chat-main");
const messagesList = $("messages-list");
const chatPlaceholder = $("chat-placeholder");
const emptyChat = $("empty-chat");

const editBanner = $("edit-banner");
const btnCancelEdit = $("btn-cancel-edit");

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
let openSeq = 0;

let msgUnsub = null;
let chatsUnsub = null;
let profileUnsub = null;
let statusInterval = null;
let generalReady = null;
let firstChatsLoad = true;

const chatsMap = new Map();
const partnerProfiles = new Map();
const partnerSubs = new Map();
const chatLastSeen = new Map();
const messagesCache = new Map();

const REACTIONS = ["👍", "❤️", "🔥", "😂", "😮", "😢"];

const AVATAR_COLORS = ["#1793d1", "#2b5278", "#e17076", "#7bc862", "#e5ca77", "#a695e7", "#ee7aae", "#6ec9cb"];
let pendingAvatarColor = "#1793d1";
let noticeTimer = null;
let toastTimer = null;

const ICON_EDIT = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg>';
const ICON_DEL = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>';
const ICON_SMILE = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><path d="M8 14s1.5 2 4 2 4-2 4-2"></path><line x1="9" y1="9" x2="9.01" y2="9"></line><line x1="15" y1="9" x2="15.01" y2="9"></line></svg>';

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
    updateMeUI();
    maybeShowUsernameBanner();
  }, (err) => console.warn("profile", err));
}

function updateMeUI() {
  const color = safeColor(myProfile?.avatarColor, myUid);
  const letter = avatarLetter(myName);
  if (navAvatar) { navAvatar.textContent = letter; navAvatar.style.background = color; }
  if (btnProfileHeader) { btnProfileHeader.textContent = letter; btnProfileHeader.style.background = color; }
  if (profileModal && !profileModal.classList.contains("hidden")) updateProfilePreview();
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
      if (c.type === "dm") {
        const other = (c.members || []).find((m) => m !== myUid);
        if (other) watchPartner(other);
      }
    });
    renderChats();
    detectNewMessages();
  }, (err) => console.warn("chats", err));
}

function watchPartner(uid) {
  if (!uid || uid === myUid || partnerSubs.has(uid)) return;
  const unsub = onSnapshot(doc(db, "users", uid), (snap) => {
    if (snap.exists()) partnerProfiles.set(uid, normalizeProfile(snap.data()));
    renderChats();
    if (currentChatType === "dm") updateChatHeader();
  }, (err) => console.warn("partner", err));
  partnerSubs.set(uid, unsub);
}

function dmId(a, b) {
  return `dm_${[a, b].sort().join("_")}`;
}

function renderChats() {
  chatsList.innerHTML = "";
  const dms = [...chatsMap.values()]
    .filter((c) => c.type === "dm")
    .sort((a, b) => {
      const ta = toMs(a.lastMessageAt);
      const tb = toMs(b.lastMessageAt);
      return tb - ta;
    });

  dms.forEach((c) => {
    const other = (c.members || []).find((m) => m !== myUid);
    const p = partnerProfiles.get(other) || {};
    const title = p.displayName || "Пользователь";
    const uname = p.username ? "@" + p.username : "";
    const online = isOnline(p);
    const time = toMs(c.lastMessageAt) ? formatTime(toMs(c.lastMessageAt)) : "";
    const preview = c.lastMessage || "Нет сообщений";
    const active = c.id === currentChatId;
    const color = avatarColor(p, other);

    const btn = document.createElement("button");
    btn.className = `w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors ${active ? "chat-active" : "hover:bg-tg-hover"}`;
    btn.innerHTML = `
      <div style="position:relative;flex-shrink:0">
        <div class="chat-avatar-circle" style="background:${color}">${escapeHtml(avatarLetter(title))}</div>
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
    chatsList.appendChild(btn);
  });

  chatsEmpty.classList.toggle("hidden", dms.length > 0);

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
      if (c.type === "dm") {
        const other = (c.members || []).find((m) => m !== myUid);
        title = partnerProfiles.get(other)?.displayName || "Пользователь";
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
  chatLastSeen.set(chatId, toMs(meta?.lastMessageAt) || Date.now());
  endEdit(true);

  if (type === "dm") {
    const other = currentChatMembers.find((m) => m !== myUid);
    if (other) watchPartner(other);
  }

  if (msgUnsub) { msgUnsub(); msgUnsub = null; }
  messagesCache.clear();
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
  }, (err) => {
    console.warn("messages", err);
    toast("Ошибка", "Не удалось загрузить сообщения");
  });

  chatHeader.classList.remove("hidden");
  chatInputBar.classList.remove("hidden");
  chatPlaceholder.classList.add("hidden");
  updateChatHeader();
  renderChats();
  if (window.innerWidth < 768) setMobileChatMode(true);
  scrollToBottom();
  setTimeout(() => messageInput.focus(), 50);
}

function updateChatHeader() {
  if (!currentChatId) return;
  if (currentChatType === "group") {
    chatAvatar.textContent = "#";
    chatAvatar.style.background = "#2b5278";
    chatTitle.textContent = "General";
    chatSubtitle.textContent = "Общий чат";
    chatCallActions.classList.add("hidden");
    setCallPeer(null);
    return;
  }
  const other = currentChatMembers.find((m) => m !== myUid);
  const p = partnerProfiles.get(other) || {};
  const name = p.displayName || "Пользователь";
  const uname = p.username ? "@" + p.username : "";
  const status = isOnline(p) ? "в сети" : formatRelative(p.lastSeen);
  chatAvatar.textContent = avatarLetter(name);
  chatAvatar.style.background = avatarColor(p, other);
  chatTitle.textContent = name;
  chatSubtitle.textContent = [uname, status].filter(Boolean).join(" · ");
  chatCallActions.classList.remove("hidden");
  if (other) setCallPeer({ uid: other, name, color: avatarColor(p, other) });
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
    setCallPeer(null);
    editingMessageId = null;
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

    const bubble = `
      <div class="msg-bubble ${mine ? "msg-out" : "msg-in"}">
        ${content}
        ${reactionsHtml(m.reactions)}
        <div class="msg-meta">${edited}<span>${time}</span></div>
      </div>`;

    const actions = `
      <div class="msg-actions">
        <button type="button" class="msg-act-btn act-react" title="Поставить реакцию" aria-label="Поставить реакцию">${ICON_SMILE}</button>
        ${mine && !imgUrl ? `<button type="button" class="msg-act-btn act-edit" title="Изменить" aria-label="Изменить">${ICON_EDIT}<span class="msg-act-label">Изменить</span></button>` : ""}
        ${mine ? `<button type="button" class="msg-act-btn danger act-del" title="Удалить" aria-label="Удалить">${ICON_DEL}<span class="msg-act-label">Удалить</span></button>` : ""}
      </div>`;

    const picker = pickerHtml(mine);

    const row = document.createElement("div");
    row.className = `msg-row flex items-end gap-2 ${mine ? "justify-end" : "justify-start"}`;
    row.dataset.id = id;

    if (mine) {
      const meColor = safeColor(myProfile?.avatarColor, myUid);
      row.innerHTML = `
        ${actions}
        <div class="msg-wrap max-w-[75%] md:max-w-[70%]">${picker}${bubble}</div>
        <div class="msg-avatar" style="background:${meColor}">${escapeHtml(avatarLetter(myName))}</div>`;
    } else {
      const otherColor = colorFor(m.senderId);
      const nameLine = currentChatType === "group"
        ? `<div class="text-[11px] font-medium mb-0.5" style="color:${otherColor}">${escapeHtml(m.senderName || "Пользователь")}</div>`
        : "";
      row.innerHTML = `
        <div class="msg-avatar" style="background:${otherColor}">${escapeHtml(avatarLetter(m.senderName))}</div>
        <div class="msg-wrap max-w-[75%] md:max-w-[70%]">${picker}${nameLine}${bubble}</div>`;
    }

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
  try {
    await addDoc(collection(db, "chats", currentChatId, "messages"), {
      chatId: currentChatId,
      senderId: myUid,
      senderName: myName,
      text: text || "",
      imageUrl: imageUrl || null,
      createdAt: serverTimestamp(),
      edited: false,
    });
    await setDoc(doc(db, "chats", currentChatId), {
      lastMessage: text || (imageUrl ? "Изображение" : ""),
      lastMessageAt: serverTimestamp(),
    }, { merge: true });
    messageInput.value = "";
    btnSend.disabled = true;
  } catch (err) {
    toast("Ошибка отправки", err.message);
  }
}

function startEdit(id, text) {
  editingMessageId = id;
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
  renderColorSwatches();
  updateProfilePreview();
  profileModal.classList.remove("hidden");
  setTimeout(() => profileName.focus(), 50);
}

function closeProfile() {
  profileModal.classList.add("hidden");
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
  profileAvatarPreview.style.background = pendingAvatarColor;
  profileAvatarPreview.textContent = avatarLetter(profileName.value || myName);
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
    else openChat(c.id, "dm", c.members || []);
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
  chatCallActions.classList.add("hidden");
  setCallPeer(null);
  editingMessageId = null;
  messagesCache.clear();
  messageInput.value = "";
  btnSend.textContent = "Отправить";
  btnSend.disabled = true;
  profileModal.classList.add("hidden");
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
  messagesList.innerHTML = "";
  chatsList.innerHTML = "";
  currentChatId = null;
  currentChatType = null;
  currentChatMembers = [];
  resetUI();
}

// ---------- Слушатели ----------
btnSend.addEventListener("click", handleSend);
messageInput.addEventListener("input", () => {
  btnSend.disabled = !messageInput.value.trim();
});
messageInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    handleSend();
  }
});
fileInput.addEventListener("change", handleFile);
btnCancelEdit.addEventListener("click", () => endEdit(true));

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

// Страховка: если Firebase восстановил сессию раньше, чем app.js
// успел подписаться на arch:auth, инициализируемся вручную.
// Повторное событие с тем же uid отсекается guard-ом выше.
if (auth.currentUser) {
  window.dispatchEvent(
    new CustomEvent("arch:auth", { detail: { user: auth.currentUser } })
  );
}
