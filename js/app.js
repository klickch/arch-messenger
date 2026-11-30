import { auth, db, updateUserStatus } from "./auth.js";
import { signOut } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";
import { compressImage } from "./utils.js";
import { playNotifySound } from "./sound.js";
import {
  collection,
  doc,
  setDoc,
  addDoc,
  serverTimestamp,
  query,
  where,
  onSnapshot,
  getDoc,
  arrayUnion,
  orderBy,
  limit,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";

// ---------- Элементы DOM ----------
const appMain = document.getElementById("app-main");
const viewAuth = document.getElementById("view-auth");
const viewRegister = document.getElementById("view-register");

const chatsListMobile = document.getElementById("chats-list-mobile");
const chatsListDesktop = document.getElementById("chats-list-desktop");
const usersListMobile = document.getElementById("users-list-mobile");
const usersListDesktop = document.getElementById("users-list-desktop");
const onlineCountMobile = document.getElementById("online-count-mobile");
const onlineCountDesktop = document.getElementById("online-count-desktop");

const messagesList = document.getElementById("messages-list");
const emptyChat = document.getElementById("empty-chat");
const chatTitleMobile = document.getElementById("chat-title-mobile");
const chatSubtitleMobile = document.getElementById("chat-subtitle-mobile");
const messageInput = document.getElementById("message-input");
const btnSend = document.getElementById("btn-send");
const fileInput = document.getElementById("file-input");
const btnBackChats = document.getElementById("btn-back-to-chats");
const msgNotice = document.getElementById("msg-notice");
const noticeChat = document.getElementById("notice-chat");
const btnLogout = document.getElementById("btn-logout");
const btnMobileLogout = document.getElementById("btn-mobile-logout");
const btnNewDM = document.getElementById("btn-new-dm");
const btnNewDMDesktop = document.getElementById("btn-new-dm-desktop");
const btnMobileMenu = document.getElementById("btn-mobile-menu");

const panelList = document.getElementById("panel-list");
const panelChat = document.getElementById("panel-chat");

// ---------- Состояние ----------
let myUid = null;
let myName = "";
let currentChatId = null;
let currentChatType = null;
let currentChatName = "";
let currentChatMembers = [];

let msgUnsub = null;
let chatsUnsub = null;
let usersUnsub = null;
let statusInterval = null;

const usersMap = new Map();      // uid -> {displayName, online, lastSeen}
const chatsMap = new Map();      // chatId -> chat data
const chatLastSeen = new Map();  // chatId -> lastMessageAt (ms)
let firstChatsLoad = true;

// ---------- Инициализация после входа ----------
window.addEventListener("arch:auth", (e) => {
  const { user } = e.detail;
  myUid = user.uid;
  myName = user.displayName || "Пользователь";
  document.getElementById("desktop-user-status").textContent = `В сети как ${myName}`;
  document.getElementById("mobile-user-status").textContent = `В сети как ${myName}`;
  appMain.classList.remove("hidden");
  viewAuth.classList.add("hidden");
  viewRegister.classList.add("hidden");
  startStatusHeartbeat();
  initUsers();
  initChats();
  setupMobile();
  // На десктопе сразу показываем окно чата, на мобильных — только список
  if (window.innerWidth >= 768) {
    panelChat.classList.remove("hidden");
  }
});

window.addEventListener("arch:unauth", () => {
  myUid = null;
  stopAllListeners();
  appMain.classList.add("hidden");
  viewAuth.classList.remove("hidden");
});

// ---------- Пользователи и статус «в сети» ----------
function initUsers() {
  const q = query(collection(db, "users"));
  usersUnsub = onSnapshot(q, (snap) => {
    usersMap.clear();
    snap.forEach((d) => {
      const data = d.data();
      usersMap.set(d.id, {
        displayName: data.displayName || "Пользователь",
        online: !!data.online,
        lastSeen: data.lastSeen ? data.lastSeen.toMillis() : 0,
      });
    });
    renderUsersList();
    renderOnlineCount();
    renderChats();
  });
}

function renderUsersList() {
  const me = myUid;
  const others = [...usersMap.entries()].filter(([uid]) => uid !== me);
  const build = (el) => {
    el.innerHTML = "";
    others.forEach(([uid, u]) => {
      const online = u.online || Date.now() - u.lastSeen < 5 * 60 * 1000;
      const div = document.createElement("div");
      div.className = "flex items-center gap-2.5 px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 cursor-pointer transition-colors group";
      div.innerHTML = `
        <div class="w-7 h-7 rounded-full bg-arch-blue/20 flex items-center justify-center text-[10px] font-bold text-arch-blue shrink-0">${avatarLetter(u.displayName)}</div>
        <div class="min-w-0 flex-1">
          <div class="text-sm text-white truncate">${escapeHtml(u.displayName)}</div>
          <div class="text-[10px] text-arch-muted">${online ? "В сети" : "Не в сети"}</div>
        </div>
        <span class="text-xs font-medium ${online ? "text-green-400" : "text-arch-muted"}">${online ? "\u25CF" : "\u25CB"}</span>
      `;
      div.onclick = () => openDM(uid);
      el.appendChild(div);
    });
  };
  build(usersListMobile);
  build(usersListDesktop);
}

function renderOnlineCount() {
  let n = 0;
  usersMap.forEach((u) => {
    if (u.online || Date.now() - u.lastSeen < 5 * 60 * 1000) n++;
  });
  onlineCountMobile.textContent = n;
  onlineCountDesktop.textContent = n;
}

function avatarLetter(name) {
  return String(name || "?").charAt(0).toUpperCase();
}

// ---------- Heartbeat статуса ----------
function startStatusHeartbeat() {
  if (statusInterval) clearInterval(statusInterval);
  updateUserStatus(true);
  statusInterval = setInterval(() => {
    if (myUid && document.visibilityState === "visible") updateUserStatus(true);
  }, 60000);
  document.addEventListener("visibilitychange", () => {
    if (myUid) updateUserStatus(document.visibilityState === "visible");
  });
}
function stopStatusHeartbeat() {
  if (statusInterval) clearInterval(statusInterval);
  statusInterval = null;
}

// ---------- Список чатов ----------
function initChats() {
  ensureGeneralChat();
  const q = query(collection(db, "chats"), where("members", "array-contains", myUid));
  chatsUnsub = onSnapshot(q, (snap) => {
    const chats = [];
    chatsMap.clear();
    snap.forEach((d) => {
      const data = d.data();
      const entry = { id: d.id, ...data };
      chats.push(entry);
      chatsMap.set(d.id, entry);
    });
    // Сортировка на клиенте (чтобы не требовать составного индекса Firestore)
    chats.sort((a, b) => {
      const ta = a.lastMessageAt ? a.lastMessageAt.toMillis() : 0;
      const tb = b.lastMessageAt ? b.lastMessageAt.toMillis() : 0;
      return tb - ta;
    });
    renderChats(chats);

    // Детекция новых сообщений для звукового уведомления (в других чатах)
    chats.forEach((c) => {
      const now = c.lastMessageAt ? c.lastMessageAt.toMillis() : 0;
      const prev = chatLastSeen.get(c.id);
      if (now > 0) chatLastSeen.set(c.id, now);
      if (!firstChatsLoad && prev !== undefined && now > prev && c.id !== currentChatId) {
        const title = c.type === "group" ? (c.name || "Общий чат") : dmName(c);
        notifyNewMessage(c.id, title, c.lastMessage || "");
      }
    });
    firstChatsLoad = false;
  });
}

async function ensureGeneralChat() {
  const ref = doc(db, "chats", "general");
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, {
      id: "general",
      type: "group",
      name: "Общий чат",
      members: [myUid],
      createdAt: serverTimestamp(),
    });
  } else {
    await setDoc(ref, { members: arrayUnion(myUid) }, { merge: true });
  }
}

function dmId(uidA, uidB) {
  return `dm_${[uidA, uidB].sort().join("_")}`;
}

async function openDM(uidB) {
  if (uidB === myUid) return;
  const id = dmId(myUid, uidB);
  const ref = doc(db, "chats", id);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, {
      id,
      type: "dm",
      members: [myUid, uidB],
      createdAt: serverTimestamp(),
    });
  }
  const other = usersMap.get(uidB);
  openChat(id, "dm", other ? other.displayName : "Пользователь", [myUid, uidB]);
}

function dmName(chat) {
  const other = (chat.members || []).find((m) => m !== myUid);
  return other ? (usersMap.get(other)?.displayName || "Пользователь") : "Пользователь";
}

function openChat(chatId, type, name, members) {
  currentChatId = chatId;
  currentChatType = type;
  currentChatName = name;
  currentChatMembers = members || [];
  chatLastSeen.set(chatId, Date.now());

  if (msgUnsub) msgUnsub();
  const msgsRef = collection(db, "chats", chatId, "messages");
  const q = query(msgsRef, orderBy("createdAt", "asc"), limit(100));
  msgUnsub = onSnapshot(q, (snap) => {
    renderMessages(snap);
    // Звук при получении сообщения в текущем чате, если вкладка не в фокусе
    snap.docChanges().forEach((change) => {
      if (change.type === "added" && document.hidden) {
        const m = change.doc.data();
        if (m.senderId !== myUid) playNotifySound();
      }
    });
  });

  chatTitleMobile.textContent = name;
  chatSubtitleMobile.textContent =
    type === "group"
      ? "Общий чат для всех участников"
      : statusText((members || []).filter((m) => m !== myUid)[0]);

  setMobileChatMode(true);
  scrollToBottom();
}

function statusText(uid) {
  const u = usersMap.get(uid);
  if (!u) return "\u2014";
  const online = u.online || Date.now() - u.lastSeen < 5 * 60 * 1000;
  return online ? "В сети" : "Был(а) в сети " + formatRelative(u.lastSeen);
}

function setMobileChatMode(inChat) {
  const isMobile = window.innerWidth < 768;
  const btnBack = document.getElementById("btn-back-to-chats");
  if (!isMobile) return;
  if (inChat) {
    panelList.classList.add("hidden");
    panelChat.classList.remove("hidden");
    btnBack.classList.remove("hidden");
  } else {
    panelList.classList.remove("hidden");
    panelChat.classList.add("hidden");
    btnBack.classList.add("hidden");
    if (msgUnsub) { msgUnsub(); msgUnsub = null; }
    messagesList.innerHTML = "";
    emptyChat.classList.add("hidden");
    chatTitleMobile.textContent = "\u0427\u0430\u0442";
    chatSubtitleMobile.textContent = "\u2014";
  }
}

function onlineCountFromMap() {
  let n = 0;
  usersMap.forEach((u) => {
    if (u.online || Date.now() - u.lastSeen < 5 * 60 * 1000) n++;
  });
  return n;
}

function renderChats(chats) {
  const build = (el) => {
    el.innerHTML = "";
    chats.forEach((c) => {
      const isGroup = c.type === "group";
      const title = isGroup ? (c.name || "Общий чат") : dmName(c);
      const subtitle = isGroup
        ? `Онлайн: ${onlineCountFromMap()}`
        : statusText((c.members || []).filter((m) => m !== myUid)[0]);
      const preview = c.lastMessage || "Начните общение";
      const time = c.lastMessageAt ? formatTime(c.lastMessageAt.toMillis()) : "";
      const active = c.id === currentChatId;
      const div = document.createElement("button");
      div.className = `w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all ${active ? "bg-arch-blue/10 border border-arch-blue/30" : "bg-arch-panel border border-white/5 hover:bg-white/5 hover:border-arch-blue/20"}`;
      div.innerHTML = `
        <div class="w-10 h-10 ${isGroup ? "bg-arch-blue/20" : "bg-white/10"} rounded-full flex items-center justify-center text-${isGroup ? "arch-blue" : "white"} font-bold shrink-0">${isGroup ? "#" : avatarLetter(title)}</div>
        <div class="min-w-0 flex-1">
          <div class="text-sm font-medium text-white truncate">${escapeHtml(title)}</div>
          <div class="text-xs text-arch-muted truncate">${escapeHtml(subtitle)}</div>
        </div>
        <div class="text-right hidden md:block">
          <div class="text-xs font-medium ${active ? "text-arch-blue" : "text-white"} truncate max-w-[120px]">${escapeHtml(preview.length > 24 ? preview.slice(0, 24) + "\u2026" : preview)}</div>
          <div class="text-xs text-arch-muted">${time}</div>
        </div>
      `;
      div.onclick = () => openChat(c.id, c.type, title, c.members || []);
      el.appendChild(div);
    });
  };
  build(chatsListMobile);
  build(chatsListDesktop);
}

// ---------- Сообщения ----------
function renderMessages(snap) {
  messagesList.innerHTML = "";
  let hasAny = false;
  snap.forEach((d) => {
    const m = d.data();
    const mine = m.senderId === myUid;
    const el = document.createElement("div");
    el.className = `msg-enter flex ${mine ? "justify-end" : "justify-start"} gap-2`;
    const senderName = mine ? "Вы" : (m.senderName || "Пользователь");
    const time = m.createdAt ? formatTime(m.createdAt.toMillis()) : "";
    const content = m.imageUrl
      ? `<a href="${m.imageUrl}" target="_blank" rel="noopener noreferrer" class="block mt-1.5 rounded-lg border border-white/10 overflow-hidden max-h-64"><img src="${escapeHtml(m.imageUrl)}" class="block w-full h-full object-cover" alt="Изображение" loading="lazy"></a>`
      : `<div class="text-sm whitespace-pre-wrap text-white">${escapeHtml(m.text || "")}</div>`;
    const bubbleClass = mine
      ? "bg-arch-blue text-white rounded-xl rounded-tr-none px-3 py-2 shadow-arch-msg"
      : "bg-white/5 text-white rounded-xl rounded-tl-none px-3 py-2 border border-white/5";
    el.innerHTML = `
      ${!mine ? `<div class="w-7 h-7 rounded-full bg-white/10 flex items-center justify-center text-[10px] font-bold shrink-0">${avatarLetter(senderName)}</div>` : ""}
      <div class="max-w-[72%] md:max-w-[70%]">
        <div class="text-xs ${mine ? "text-right" : ""} text-arch-muted mb-1">${!mine ? escapeHtml(senderName) + " " : ""}${time}</div>
        <div class="${bubbleClass}">${content}</div>
        ${mine ? `<div class="text-[10px] text-right text-arch-muted mt-0.5">\u2714</div>` : ""}
      </div>
      ${mine ? `<div class="w-7 h-7 rounded-full bg-arch-blue flex items-center justify-center text-[10px] font-bold text-white shrink-0">${avatarLetter(myName)}</div>` : ""}
    `;
    messagesList.appendChild(el);
    hasAny = true;
  });
  emptyChat.classList.toggle("hidden", hasAny);
}

function scrollToBottom() {
  const container = document.getElementById("chat-main");
  if (container) setTimeout(() => { container.scrollTop = container.scrollHeight; }, 50);
}

// ---------- Отправка сообщения ----------
async function send(text, imageUrl) {
  if (!currentChatId) return;
  await addDoc(collection(db, "chats", currentChatId, "messages"), {
    chatId: currentChatId,
    senderId: myUid,
    senderName: myName,
    text: text || "",
    imageUrl: imageUrl || null,
    createdAt: serverTimestamp(),
  });
  await setDoc(doc(db, "chats", currentChatId), {
    lastMessage: text || (imageUrl ? "\u0418\u0437\u043e\u0431\u0440\u0430\u0436\u0435\u043d\u0438\u0435" : ""),
    lastMessageAt: serverTimestamp(),
  }, { merge: true });
  messageInput.value = "";
  btnSend.disabled = true;
}

btnSend.addEventListener("click", () => {
  const text = messageInput.value.trim();
  if (!text) return;
  send(text, null);
});

messageInput.addEventListener("input", () => {
  btnSend.disabled = !messageInput.value.trim();
});

messageInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    btnSend.click();
  }
});

fileInput.addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  if (!file.type || !file.type.startsWith("image/")) {
    toast("Ошибка", "Выберите изображение");
    return;
  }
  btnSend.disabled = true;
  try {
    const base64 = await compressImage(file, { maxWidth: 800, quality: 0.7 });
    await send(null, base64);
  } catch (err) {
    toast("Ошибка изображения", err.message);
  } finally {
    fileInput.value = "";
    btnSend.disabled = false;
  }
});

// ---------- Уведомления о новых сообщениях ----------
function notifyNewMessage(chatId, name, preview) {
  msgNotice.dataset.chatId = chatId;
  noticeChat.textContent = escapeHtml(name) + (preview ? ` \u2014 ${preview.length > 30 ? preview.slice(0, 30) + "\u2026" : preview}` : "");
  msgNotice.classList.remove("opacity-0", "pointer-events-none");
  playNotifySound();
  setTimeout(() => { msgNotice.classList.add("opacity-0", "pointer-events-none"); }, 6000);
}
msgNotice.addEventListener("click", () => {
  const id = msgNotice.dataset.chatId;
  const c = chatsMap.get(id);
  if (c) {
    const title = c.type === "group" ? (c.name || "Общий чат") : dmName(c);
    openChat(c.id, c.type, title, c.members || []);
  }
  msgNotice.classList.add("opacity-0", "pointer-events-none");
});

// ---------- Вспомогательное ----------
function toast(title, body) {
  const el = document.getElementById("toast");
  el.innerHTML = `<div class="font-medium text-white">${escapeHtml(title)}</div><div class="text-[11px] text-arch-muted">${escapeHtml(body)}</div>`;
  el.classList.remove("translate-y-20", "opacity-0");
  setTimeout(() => { el.classList.add("translate-y-20", "opacity-0"); }, 2500);
}

function formatTime(ms) {
  return new Date(ms).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}
function formatRelative(ms) {
  if (!ms) return "\u2014";
  return new Date(ms).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ---------- Выход ----------
btnLogout.addEventListener("click", async () => {
  await updateUserStatus(false);
  await signOut(auth);
});
btnMobileLogout.addEventListener("click", async () => {
  await updateUserStatus(false);
  await signOut(auth);
});

// ---------- Навигация ----------
function setupMobile() {
  const btnBack = document.getElementById("btn-back-to-chats");
  btnMobileMenu.addEventListener("click", () => {
    const inChat = !panelChat.classList.contains("hidden");
    if (inChat) setMobileChatMode(false);
  });
  btnBack.addEventListener("click", () => setMobileChatMode(false));
  btnNewDM.addEventListener("click", () => setMobileChatMode(false));
  btnNewDMDesktop.addEventListener("click", () => setMobileChatMode(false));
}

function stopAllListeners() {
  if (msgUnsub) msgUnsub();
  if (chatsUnsub) chatsUnsub();
  if (usersUnsub) usersUnsub();
  msgUnsub = chatsUnsub = usersUnsub = null;
  stopStatusHeartbeat();
  messagesList.innerHTML = "";
  chatsListMobile.innerHTML = "";
  chatsListDesktop.innerHTML = "";
  usersListMobile.innerHTML = "";
  usersListDesktop.innerHTML = "";
  currentChatId = null;
}
