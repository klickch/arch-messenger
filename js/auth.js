import { auth, db } from "./firebase.js";
import { INVITE_CODE } from "../config.js";
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  onAuthStateChanged,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";
import { setDoc, doc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";

export let currentUser = null;
export { auth, db };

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

export async function updateUserStatus(online) {
  if (!currentUser) return;
  try {
    await setDoc(doc(db, "users", currentUser.uid), {
      lastSeen: serverTimestamp(),
      online: online === true,
    }, { merge: true });
  } catch (err) {
    console.warn("Не удалось обновить статус:", err);
  }
}

// Обновление lastSeen при активности / уходе со страницы
document.addEventListener("visibilitychange", () => {
  if (currentUser) updateUserStatus(document.visibilityState === "visible");
});
window.addEventListener("beforeunload", () => {
  if (currentUser) updateUserStatus(false);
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
  const email = document.getElementById("reg-email").value.trim();
  const password = document.getElementById("reg-password").value;
  const invite = document.getElementById("reg-invite").value.trim();

  if (invite !== INVITE_CODE) {
    alert("Неверный инвайт-код. Регистрация недоступна.");
    return;
  }

  try {
    const uc = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(uc.user, { displayName: name });
    currentUser = uc.user;
    await setDoc(doc(db, "users", uc.user.uid), {
      uid: uc.user.uid,
      displayName: name,
      email: email,
      lastSeen: serverTimestamp(),
      online: true,
      createdAt: serverTimestamp(),
    });
    await updateUserStatus(true);
    window.dispatchEvent(new CustomEvent("arch:auth", { detail: { user: uc.user } }));
    showView("app");
    e.target.reset();
  } catch (err) {
    alert("Ошибка регистрации: " + err.message);
  }
});

// ---------- Переключение экранов ----------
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
