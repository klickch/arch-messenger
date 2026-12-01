import { auth, db } from "./firebase.js";
import { INVITE_CODE } from "../config.js";
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  onAuthStateChanged,
  deleteUser,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";
import {
  setDoc,
  doc,
  serverTimestamp,
  getDoc,
  deleteDoc,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";

export let currentUser = null;
export { auth, db };

// ---------- Юзернеймы ----------
export function normalizeUsername(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9_]/g, "");
}

export function isValidUsername(u) {
  return /^[a-z0-9_]{3,20}$/.test(u);
}

// Реестр @username -> uid. Документ с id = username гарантирует
// уникальность ника (создать второй такой документ нельзя).
export async function isUsernameTaken(username, exceptUid = null) {
  const snap = await getDoc(doc(db, "usernames", username));
  if (!snap.exists()) return false;
  return !exceptUid || snap.data().uid !== exceptUid;
}

export async function claimUsername(username, uid) {
  await setDoc(doc(db, "usernames", username), {
    uid,
    createdAt: serverTimestamp(),
  });
}

export async function releaseUsername(username, uid) {
  if (!username) return;
  const ref = doc(db, "usernames", username);
  const snap = await getDoc(ref);
  if (snap.exists() && snap.data().uid === uid) {
    await deleteDoc(ref);
  }
}

// ---------- Экраны ----------
const views = {
  auth: document.getElementById("view-auth"),
  register: document.getElementById("view-register"),
  app: document.getElementById("app-main"),
};

export function showView(id) {
  Object.values(views).forEach((v) => {
    if (v) v.classList.add("hidden");
  });
  const target = views[id];
  if (target) target.classList.remove("hidden");
}

// ---------- Статус «в сети» ----------
export async function updateUserStatus(online) {
  if (!currentUser) return;
  try {
    await setDoc(
      doc(db, "users", currentUser.uid),
      { lastSeen: serverTimestamp(), online: online === true },
      { merge: true }
    );
  } catch (err) {
    console.warn("Не удалось обновить статус:", err);
  }
}

document.addEventListener("visibilitychange", () => {
  if (currentUser) updateUserStatus(document.visibilityState === "visible");
});
window.addEventListener("beforeunload", () => {
  if (currentUser) updateUserStatus(false);
});

// Живая нормализация поля юзернейма при регистрации
const regUsername = document.getElementById("reg-username");
regUsername?.addEventListener("input", (e) => {
  e.target.value = normalizeUsername(e.target.value);
});

// ---------- Вход ----------
document.getElementById("form-login")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = document.getElementById("login-email").value.trim();
  const password = document.getElementById("login-password").value;
  try {
    const uc = await signInWithEmailAndPassword(auth, email, password);
    currentUser = uc.user;
    await updateUserStatus(true);
    showView("app");
    e.target.reset();
  } catch (err) {
    alert("Ошибка входа: " + err.message);
  }
});

// ---------- Регистрация ----------
document.getElementById("form-register")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = document.getElementById("reg-name").value.trim();
  const username = normalizeUsername(regUsername.value);
  const email = document.getElementById("reg-email").value.trim();
  const password = document.getElementById("reg-password").value;
  const invite = document.getElementById("reg-invite").value.trim();

  if (!name) {
    alert("Введите отображаемое имя.");
    return;
  }
  if (!isValidUsername(username)) {
    alert("Юзернейм должен содержать 3–20 символов: латиница, цифры или _.");
    return;
  }
  if (invite !== INVITE_CODE) {
    alert("Неверный код приглашения. Регистрация недоступна.");
    return;
  }

  try {
    // Проверка занятости @username до создания аккаунта
    if (await isUsernameTaken(username)) {
      alert("Юзернейм @" + username + " уже занят. Выберите другой.");
      return;
    }

    const uc = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(uc.user, { displayName: name });
    currentUser = uc.user;

    // Резервируем ник. Если его успели занять между проверкой и записью —
    // откатываем созданный аккаунт. При сетевой ошибке аккаунт оставляем:
    // пользователь сможет задать @username в профиле.
    let claimed = false;
    try {
      await claimUsername(username, uc.user.uid);
      claimed = true;
    } catch (claimErr) {
      const stillTaken = await isUsernameTaken(username, uc.user.uid).catch(() => false);
      if (claimErr && claimErr.code === "permission-denied" && stillTaken) {
        await deleteDoc(doc(db, "users", uc.user.uid)).catch(() => {});
        await deleteUser(uc.user).catch(() => {});
        alert("Юзернейм @" + username + " уже занят. Выберите другой.");
        return;
      }
      showView("app");
      alert("Аккаунт создан, но не удалось закрепить @" + username + ". Задайте его в профиле.");
      return;
    }

    try {
      await setDoc(doc(db, "users", uc.user.uid), {
        uid: uc.user.uid,
        displayName: name,
        username: username,
        email: email,
        lastSeen: serverTimestamp(),
        online: true,
        createdAt: serverTimestamp(),
      });
    } catch (writeErr) {
      if (claimed) await releaseUsername(username, uc.user.uid).catch(() => {});
      showView("app");
      alert("Аккаунт создан, но профиль не сохранился. Задайте @username в настройках профиля.");
      return;
    }

    await updateUserStatus(true);
    showView("app");
    e.target.reset();
  } catch (err) {
    alert("Ошибка регистрации: " + err.message);
  }
});

// ---------- Навигация между экранами входа ----------
document.getElementById("btn-show-register")?.addEventListener("click", () => showView("register"));
document.getElementById("btn-show-login")?.addEventListener("click", () => showView("auth"));
document.getElementById("btn-back-login")?.addEventListener("click", () => showView("auth"));

// ---------- Состояние авторизации ----------
onAuthStateChanged(auth, (user) => {
  if (user) {
    currentUser = user;
    showView("app");
    window.dispatchEvent(new CustomEvent("arch:auth", { detail: { user } }));
  } else {
    currentUser = null;
    showView("auth");
    window.dispatchEvent(new CustomEvent("arch:unauth"));
  }
});
