// Групповые чаты: создание, участники, роли и настройки.
// Модуль сам управляет модальными окнами и не требует сборщика.
import { auth, db, normalizeUsername, isValidUsername } from "./auth.js";
import {
  processAvatarFile,
  safeAvatarUrl,
  avatarHtml,
  setAvatarElement,
  openModal,
  closeModal,
  hideModalNow,
} from "./utils.js";
import { registerProfile, identityInlineHtml } from "./admin.js";
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  updateDoc,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";

const $ = (id) => document.getElementById(id);

const AVATAR_COLORS = ["#1793d1", "#2b5278", "#e17076", "#7bc862", "#e5ca77", "#a695e7", "#ee7aae", "#6ec9cb"];
const GROUP_INVITE_BLOCKED = "Пользователь запретил добавлять себя в группы";

function groupInvitesBlocked(profile) {
  return !!profile && !!profile.privacy && profile.privacy.groupInvites === "nobody";
}

let ctx = {
  onCreated: () => {},
  onExit: () => {},
  toast: () => {},
};

let initialized = false;
let selectedMembers = [];

let infoUnsub = null;
let infoChatId = null;
let infoChat = null;
let infoRenderToken = 0;
const infoProfiles = new Map();
const infoProfilePromises = new Map();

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
function safeColor(c, id) {
  return /^#[0-9a-fA-F]{6}$/.test(String(c || "")) ? c : colorFor(id);
}
function plural(n, forms) {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return forms[2];
  if (last > 1 && last < 5) return forms[1];
  if (last === 1) return forms[0];
  return forms[2];
}

function showStatus(el, text, isError = false) {
  if (!el) return;
  el.textContent = text || "";
  el.classList.toggle("hidden", !text);
  el.classList.toggle("text-red-400", !!isError);
  el.classList.toggle("text-tg-muted", !isError);
}

// ---------- Создание группы ----------
function openCreate() {
  if (!auth.currentUser) return;
  selectedMembers = [];
  $("group-title-input").value = "";
  $("group-member-search").value = "";
  showStatus($("group-member-status"), "");
  showStatus($("group-create-error"), "");
  renderSelectedMembers();
  openModal($("group-create-modal"));
  setTimeout(() => $("group-title-input")?.focus(), 50);
}

function closeCreate() {
  closeModal($("group-create-modal"));
  selectedMembers = [];
}

function renderSelectedMembers() {
  const box = $("group-members-chips");
  if (!box) return;
  box.innerHTML = "";
  if (!selectedMembers.length) {
    box.innerHTML = '<span class="text-[11px] text-tg-muted">Пока никого не добавили — группу можно создать и позже пригласить участников.</span>';
    return;
  }
  selectedMembers.forEach((m) => {
    const chip = document.createElement("span");
    chip.className = "group-chip";
    chip.innerHTML = `
      ${avatarHtml(m.avatarUrl, m.displayName, m.color, "group-chip-avatar")}
      <span class="truncate">${escapeHtml(m.displayName)}</span>
      <span class="text-[10px] text-tg-muted truncate">@${escapeHtml(m.username)}</span>
      <button type="button" class="group-chip-remove" data-uid="${escapeHtml(m.uid)}" title="Убрать" aria-label="Убрать участника">✕</button>
    `;
    box.appendChild(chip);
  });
}

async function lookupUsername(uname) {
  const link = await getDoc(doc(db, "usernames", uname));
  if (!link.exists()) return null;
  const uid = link.data().uid;
  if (!uid) return null;
  const us = await getDoc(doc(db, "users", uid));
  if (!us.exists()) return null;
  return { uid, profile: us.data() };
}

async function searchMember(e) {
  if (e) e.preventDefault();
  const input = $("group-member-search");
  const statusEl = $("group-member-status");
  const uname = normalizeUsername(input.value);
  if (!isValidUsername(uname)) {
    showStatus(statusEl, "Введите @username: 3–20 символов (a-z, 0-9, _)", true);
    return;
  }
  if (!auth.currentUser) return;
  if (selectedMembers.some((m) => m.username === uname)) {
    showStatus(statusEl, "Этот пользователь уже добавлен", true);
    return;
  }
  showStatus(statusEl, "Поиск…");
  try {
    const found = await lookupUsername(uname);
    if (!found) {
      showStatus(statusEl, "Пользователь @" + uname + " не найден", true);
      return;
    }
    if (found.uid === auth.currentUser.uid) {
      showStatus(statusEl, "Вы уже владелец группы", true);
      return;
    }
    if (groupInvitesBlocked(found.profile)) {
      showStatus(statusEl, GROUP_INVITE_BLOCKED, true);
      return;
    }
    if (selectedMembers.some((m) => m.uid === found.uid)) {
      showStatus(statusEl, "Этот пользователь уже добавлен", true);
      return;
    }
    const p = found.profile || {};
    selectedMembers.push({
      uid: found.uid,
      username: uname,
      displayName: p.displayName || uname,
      color: safeColor(p.avatarColor, found.uid),
      avatarUrl: safeAvatarUrl(p.avatarUrl),
    });
    input.value = "";
    showStatus(statusEl, "");
    renderSelectedMembers();
    input.focus();
  } catch (err) {
    showStatus(statusEl, "Ошибка поиска: " + err.message, true);
  }
}

async function createGroup() {
  const errorEl = $("group-create-error");
  showStatus(errorEl, "");
  if (!auth.currentUser) return;
  const title = $("group-title-input").value.trim();
  if (title.length < 2 || title.length > 40) {
    showStatus(errorEl, "Название группы должно быть от 2 до 40 символов.", true);
    return;
  }

  const myUid = auth.currentUser.uid;
  if (selectedMembers.length) {
    try {
      const blocked = await Promise.all(selectedMembers.map(async (m) => {
        const snap = await getDoc(doc(db, "users", m.uid));
        return snap.exists() && groupInvitesBlocked(snap.data());
      }));
      if (blocked.some(Boolean)) {
        showStatus(errorEl, GROUP_INVITE_BLOCKED, true);
        return;
      }
    } catch (_) { /* сеть недоступна — проверка повторится на сервере */ }
  }
  const members = [myUid, ...selectedMembers.map((m) => m.uid)];
  const roles = { [myUid]: "owner" };
  selectedMembers.forEach((m) => { roles[m.uid] = "member"; });

  const submit = $("group-create-submit");
  submit.disabled = true;
  try {
    const ref = await addDoc(collection(db, "chats"), {
      type: "group",
      title,
      ownerId: myUid,
      members,
      roles,
      createdAt: serverTimestamp(),
      lastMessage: "",
      lastMessageAt: null,
    });
    closeCreate();
    ctx.toast("Группа создана", title);
    ctx.onCreated(ref.id, members, title);
  } catch (err) {
    showStatus(errorEl, "Ошибка создания: " + err.message, true);
  } finally {
    submit.disabled = false;
  }
}

// ---------- Участники и настройки ----------
async function loadProfile(uid) {
  if (infoProfiles.has(uid)) return infoProfiles.get(uid);
  if (infoProfilePromises.has(uid)) return infoProfilePromises.get(uid);
  const p = getDoc(doc(db, "users", uid))
    .then((snap) => {
      const data = snap.exists() ? snap.data() : {};
      const prof = {
        uid,
        displayName: data.displayName || "Пользователь",
        username: data.username || "",
        color: safeColor(data.avatarColor, uid),
        avatarUrl: safeAvatarUrl(data.avatarUrl),
        nameGradient: data.nameGradient || null,
        statusIcon: data.statusIcon || null,
      };
      registerProfile({ ...prof, avatarColor: data.avatarColor, username: data.username });
      infoProfiles.set(uid, prof);
      return prof;
    })
    .catch(() => {
      const prof = { uid, displayName: "Пользователь", username: "", color: colorFor(uid), avatarUrl: "" };
      infoProfiles.set(uid, prof);
      return prof;
    })
    .finally(() => infoProfilePromises.delete(uid));
  infoProfilePromises.set(uid, p);
  return p;
}

export function openGroupInfo(chatId) {
  if (!chatId || chatId === "general") return;
  disposeInfo();
  infoChatId = chatId;
  infoChat = null;
  infoRenderToken++;
  infoProfiles.clear();
  infoProfilePromises.clear();
  showStatus($("group-info-error"), "");
  showStatus($("group-info-add-status"), "");
  showStatus($("group-avatar-status"), "");
  $("group-info-add-input").value = "";
  $("group-info-members").innerHTML = "";
  $("group-info-title").value = "";
  $("group-info-count").textContent = "0 участников";
  $("group-info-role").textContent = "";
  $("group-info-avatar").textContent = "#";
  openModal($("group-info-modal"));

  infoUnsub = onSnapshot(doc(db, "chats", chatId), (snap) => {
    if (!snap.exists()) {
      closeGroupInfo();
      return;
    }
    infoChat = snap.data();
    renderInfo();
  }, (err) => {
    if (err && err.code === "permission-denied") {
      closeGroupInfo();
      ctx.toast("Группа", "Вы больше не участник группы");
      return;
    }
    showStatus($("group-info-error"), "Ошибка загрузки: " + err.message, true);
  });
}

function disposeInfo() {
  if (infoUnsub) {
    infoUnsub();
    infoUnsub = null;
  }
  infoChatId = null;
  infoChat = null;
  infoRenderToken++;
}

export function closeGroupInfo() {
  disposeInfo();
  closeModal($("group-info-modal"));
}

function currentRole(chat, uid) {
  if (!chat) return "member";
  const roles = chat.roles && typeof chat.roles === "object" ? chat.roles : {};
  if (roles[uid]) return roles[uid];
  return chat.ownerId === uid ? "owner" : "member";
}

async function renderInfo() {
  const chat = infoChat;
  if (!chat || !infoChatId) return;
  const token = ++infoRenderToken;
  const myUid = auth.currentUser?.uid;
  const members = Array.isArray(chat.members) ? [...chat.members] : [];
  const myRole = currentRole(chat, myUid);
  const isOwner = myRole === "owner";
  const canManage = isOwner || myRole === "admin";
  const title = chat.title || "Группа";

  setAvatarElement($("group-info-avatar"), chat.avatarUrl, title, "#2b5278");
  $("group-info-count").textContent = members.length + " " + plural(members.length, ["участник", "участника", "участников"]);
  $("group-info-role").textContent = isOwner
    ? "Вы владелец группы"
    : myRole === "admin" ? "Вы администратор" : "Вы участник";

  const titleInput = $("group-info-title");
  if (document.activeElement !== titleInput) titleInput.value = title;
  titleInput.disabled = !isOwner;
  $("btn-group-save-title").classList.toggle("hidden", !isOwner);

  const addForm = $("group-info-add-form");
  addForm.classList.toggle("hidden", !canManage);
  addForm.classList.toggle("flex", canManage);

  const hasAvatar = !!safeAvatarUrl(chat.avatarUrl);
  $("btn-group-upload-avatar").classList.toggle("hidden", !canManage);
  $("btn-group-remove-avatar").classList.toggle("hidden", !canManage || !hasAvatar);

  $("btn-group-leave").classList.toggle("hidden", isOwner);
  $("btn-group-delete").classList.toggle("hidden", !isOwner);

  await Promise.all(members.map(loadProfile));
  if (token !== infoRenderToken) return;

  const container = $("group-info-members");
  container.innerHTML = "";
  members.forEach((uid) => {
    const p = infoProfiles.get(uid) || { uid, displayName: "Пользователь", username: "", color: colorFor(uid) };
    const role = currentRole(chat, uid);
    const badge = role === "owner"
      ? '<span class="role-badge owner">Владелец</span>'
      : role === "admin" ? '<span class="role-badge">Админ</span>' : "";
    let actions = "";
    if (uid !== myUid) {
      if (isOwner) {
        if (role === "member") actions += `<button type="button" class="member-action-btn" data-action="promote" data-uid="${escapeHtml(uid)}">Сделать админом</button>`;
        if (role === "admin") actions += `<button type="button" class="member-action-btn" data-action="demote" data-uid="${escapeHtml(uid)}">Снять админа</button>`;
        if (role !== "owner") actions += `<button type="button" class="member-action-btn danger" data-action="remove" data-uid="${escapeHtml(uid)}">Удалить</button>`;
      } else if (myRole === "admin" && role === "member") {
        actions += `<button type="button" class="member-action-btn danger" data-action="remove" data-uid="${escapeHtml(uid)}">Удалить</button>`;
      }
    }

    const row = document.createElement("div");
    row.className = "group-member-row";
    row.dataset.uid = uid;
    row.innerHTML = `
      ${avatarHtml(p.avatarUrl, p.displayName, safeColor(p.color, uid), "group-member-avatar")}
      <div class="min-w-0 flex-1">
        <div class="group-member-name truncate">${identityInlineHtml(p, p.displayName || "Пользователь", { className: "truncate" })}${uid === myUid ? " (вы)" : ""}</div>
        <div class="group-member-uname truncate">${p.username ? "@" + escapeHtml(p.username) : "&nbsp;"}</div>
      </div>
      ${badge}
      <div class="flex flex-wrap items-center justify-end gap-1 shrink-0">${actions}</div>
    `;
    container.appendChild(row);
  });
}

async function setRole(uid, role) {
  if (!infoChatId || !uid) return;
  try {
    await updateDoc(doc(db, "chats", infoChatId), { [`roles.${uid}`]: role });
  } catch (err) {
    showStatus($("group-info-error"), "Ошибка: " + err.message, true);
  }
}

async function removeMember(uid) {
  if (!infoChatId || !uid) return;
  if (!confirm("Удалить участника из группы?")) return;
  try {
    await updateDoc(doc(db, "chats", infoChatId), {
      members: arrayRemove(uid),
      [`roles.${uid}`]: deleteField(),
    });
  } catch (err) {
    showStatus($("group-info-error"), "Ошибка: " + err.message, true);
  }
}

async function addMember(e) {
  if (e) e.preventDefault();
  const statusEl = $("group-info-add-status");
  const input = $("group-info-add-input");
  if (!infoChatId || !infoChat || !auth.currentUser) return;
  const uname = normalizeUsername(input.value);
  if (!isValidUsername(uname)) {
    showStatus(statusEl, "Введите @username: 3–20 символов (a-z, 0-9, _)", true);
    return;
  }
  showStatus(statusEl, "Поиск…");
  try {
    const found = await lookupUsername(uname);
    if (!found) {
      showStatus(statusEl, "Пользователь @" + uname + " не найден", true);
      return;
    }
    if (found.uid === auth.currentUser.uid || (infoChat.members || []).includes(found.uid)) {
      showStatus(statusEl, "Этот пользователь уже в группе", true);
      return;
    }
    if (groupInvitesBlocked(found.profile)) {
      showStatus(statusEl, GROUP_INVITE_BLOCKED, true);
      return;
    }
    await updateDoc(doc(db, "chats", infoChatId), {
      members: arrayUnion(found.uid),
      [`roles.${found.uid}`]: "member",
    });
    input.value = "";
    showStatus(statusEl, "Участник добавлен", false);
    setTimeout(() => showStatus(statusEl, ""), 2000);
  } catch (err) {
    showStatus(statusEl, "Ошибка: " + err.message, true);
  }
}

async function saveTitle() {
  if (!infoChatId || !infoChat) return;
  const title = $("group-info-title").value.trim();
  if (title.length < 2 || title.length > 40) {
    showStatus($("group-info-error"), "Название должно быть от 2 до 40 символов.", true);
    return;
  }
  try {
    await updateDoc(doc(db, "chats", infoChatId), { title });
    showStatus($("group-info-error"), "");
    ctx.toast("Группа", "Название обновлено");
  } catch (err) {
    showStatus($("group-info-error"), "Ошибка: " + err.message, true);
  }
}

async function leaveGroup() {
  if (!infoChatId || !infoChat || !auth.currentUser) return;
  const myUid = auth.currentUser.uid;
  if (currentRole(infoChat, myUid) === "owner") return;
  if (!confirm("Покинуть группу?")) return;
  const chatId = infoChatId;
  try {
    await updateDoc(doc(db, "chats", chatId), {
      members: arrayRemove(myUid),
      [`roles.${myUid}`]: deleteField(),
    });
    closeGroupInfo();
    ctx.toast("Группа", "Вы покинули группу");
    ctx.onExit(chatId);
  } catch (err) {
    showStatus($("group-info-error"), "Ошибка: " + err.message, true);
  }
}

async function deleteGroup() {
  if (!infoChatId || !infoChat || !auth.currentUser) return;
  const myUid = auth.currentUser.uid;
  if (currentRole(infoChat, myUid) !== "owner") return;
  if (!confirm("Удалить группу для всех участников? Действие необратимо.")) return;
  const chatId = infoChatId;
  try {
    await deleteDoc(doc(db, "chats", chatId));
    closeGroupInfo();
    ctx.toast("Группа", "Группа удалена");
    ctx.onExit(chatId);
  } catch (err) {
    showStatus($("group-info-error"), "Ошибка: " + err.message, true);
  }
}

// ---------- Аватарка группы ----------
async function uploadGroupAvatar(e) {
  const file = e.target.files && e.target.files[0];
  const input = $("group-avatar-input");
  if (!file || !infoChatId || !infoChat || !auth.currentUser) {
    if (input) input.value = "";
    return;
  }
  const role = currentRole(infoChat, auth.currentUser.uid);
  if (role !== "owner" && role !== "admin") {
    showStatus($("group-avatar-status"), "Только владелец или админ может менять аватарку", true);
    if (input) input.value = "";
    return;
  }
  showStatus($("group-avatar-status"), "Обработка…");
  try {
    const url = await processAvatarFile(file);
    await updateDoc(doc(db, "chats", infoChatId), { avatarUrl: url });
    showStatus($("group-avatar-status"), "Аватарка обновлена");
    setTimeout(() => showStatus($("group-avatar-status"), ""), 2000);
  } catch (err) {
    showStatus($("group-avatar-status"), "Ошибка: " + err.message, true);
  } finally {
    if (input) input.value = "";
  }
}

async function removeGroupAvatar() {
  if (!infoChatId || !infoChat || !auth.currentUser) return;
  const role = currentRole(infoChat, auth.currentUser.uid);
  if (role !== "owner" && role !== "admin") return;
  if (!confirm("Удалить аватарку группы?")) return;
  try {
    await updateDoc(doc(db, "chats", infoChatId), { avatarUrl: deleteField() });
    showStatus($("group-avatar-status"), "Аватарка удалена");
    setTimeout(() => showStatus($("group-avatar-status"), ""), 2000);
  } catch (err) {
    showStatus($("group-avatar-status"), "Ошибка: " + err.message, true);
  }
}

// ---------- Инициализация ----------
export function initGroups(options = {}) {
  ctx = { ...ctx, ...options };
  if (initialized) return;
  initialized = true;

  $("btn-new-group")?.addEventListener("click", openCreate);
  $("group-create-close")?.addEventListener("click", closeCreate);
  $("group-create-cancel")?.addEventListener("click", closeCreate);
  $("group-create-modal")?.addEventListener("click", (e) => {
    if (e.target === $("group-create-modal")) closeCreate();
  });
  $("group-member-form")?.addEventListener("submit", searchMember);
  $("group-create-submit")?.addEventListener("click", createGroup);
  $("group-members-chips")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".group-chip-remove");
    if (!btn) return;
    const uid = btn.dataset.uid;
    selectedMembers = selectedMembers.filter((m) => m.uid !== uid);
    renderSelectedMembers();
  });

  $("group-info-close")?.addEventListener("click", closeGroupInfo);
  $("group-info-modal")?.addEventListener("click", (e) => {
    if (e.target === $("group-info-modal")) closeGroupInfo();
  });
  $("group-info-add-form")?.addEventListener("submit", addMember);
  $("btn-group-save-title")?.addEventListener("click", saveTitle);
  $("btn-group-upload-avatar")?.addEventListener("click", () => $("group-avatar-input")?.click());
  $("group-avatar-input")?.addEventListener("change", uploadGroupAvatar);
  $("btn-group-remove-avatar")?.addEventListener("click", removeGroupAvatar);
  $("btn-group-leave")?.addEventListener("click", leaveGroup);
  $("btn-group-delete")?.addEventListener("click", deleteGroup);
  $("group-info-members")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const uid = btn.dataset.uid;
    const action = btn.dataset.action;
    if (action === "promote") setRole(uid, "admin");
    else if (action === "demote") setRole(uid, "member");
    else if (action === "remove") removeMember(uid);
  });
}
