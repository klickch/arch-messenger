// Аудио- и видеозвонки 1-на-1: WebRTC + Firestore-сигналинг.
// Модуль сам подписывается на arch:auth / arch:unauth и не требует сборщика.
import { auth, db } from "./auth.js";
import {
  startRingback,
  stopRingback,
  playCallConnected,
  playCallEnded,
  playMuteToggle,
} from "./sound.js";
import { setAvatarElement, safeAvatarUrl, openModal, closeModal } from "./utils.js";
import {
  addDoc,
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";

const $ = (id) => document.getElementById(id);

const incomingModal = $("call-incoming");
const incomingAvatar = $("incoming-avatar");
const incomingName = $("incoming-name");
const incomingType = $("incoming-type");
const btnAccept = $("btn-accept-call");
const btnReject = $("btn-reject-call");

const activeModal = $("call-active");
const remoteVideo = $("call-remote-video");
const localVideo = $("call-local-video");
const audioView = $("call-audio-view");
const peerAvatar = $("call-peer-avatar");
const peerName = $("call-peer-name");
const callTimerEl = $("call-timer");
const callStatusEl = $("call-status");
const btnMic = $("btn-toggle-mic");
const btnCam = $("btn-toggle-cam");
const btnEnd = $("btn-end-call");

const RTC_CONFIG = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    {
      urls: "stun:stun.relay.metered.ca:80",
    },
    {
      urls: "turn:global.relay.metered.ca:80",
      username: "71ce4136072c7df40c6edecf",
      credential: "vUuAEYPHGPtEqbn8",
    },
    {
      urls: "turn:global.relay.metered.ca:80?transport=tcp",
      username: "71ce4136072c7df40c6edecf",
      credential: "vUuAEYPHGPtEqbn8",
    },
    {
      urls: "turn:global.relay.metered.ca:443",
      username: "71ce4136072c7df40c6edecf",
      credential: "vUuAEYPHGPtEqbn8",
    },
    {
      urls: "turns:global.relay.metered.ca:443?transport=tcp",
      username: "71ce4136072c7df40c6edecf",
      credential: "vUuAEYPHGPtEqbn8",
    },
  ],
};

const AVATAR_COLORS = ["#1793d1", "#2b5278", "#e17076", "#7bc862", "#e5ca77", "#a695e7", "#ee7aae", "#6ec9cb"];
const RING_TIMEOUT_MS = 45000;

let me = null;               // { uid, name, color, avatarUrl }
let peer = null;             // { uid, name, color, avatarUrl }

let pc = null;               // RTCPeerConnection
let localStream = null;      // MediaStream
let activeCall = null;       // { id, role: "caller" | "callee", withVideo }
let incoming = null;         // { id, data, ts }

let incomingUnsub = null;
let callDocUnsub = null;
let remoteCandUnsub = null;

let pendingCandidates = [];
let remoteDescSet = false;
let answerStarted = false;

let timerId = null;
let callStartedAt = 0;
let answerTimeout = null;

let ringId = null;
let ringCtx = null;
let incomingTimer = null;
let connectedSoundPlayed = false;
let ringbackActive = false;

const CALL_PRIVACY_BLOCKED = "Пользователь ограничил входящие звонки";

// ---------- Утилиты ----------
function notify(title, body) {
  window.dispatchEvent(
    new CustomEvent("arch:toast", { detail: { title, body: body || "" } })
  );
}

function toMs(v) {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  const n = typeof v === "number" ? v : Date.parse(v);
  return Number.isFinite(n) ? n : 0;
}

function letter(name) {
  return String(name || "?").trim().charAt(0).toUpperCase() || "?";
}

function safeColor(c, id) {
  if (/^#[0-9a-fA-F]{6}$/.test(String(c || ""))) return c;
  const s = String(id || "");
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % AVATAR_COLORS.length;
  return AVATAR_COLORS[h];
}

function mediaError(err) {
  const name = err && err.name;
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Доступ к микрофону или камере запрещён. Разрешите его в настройках браузера.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "Микрофон или камера не найдены. Проверьте подключение устройства.";
  }
  if (name === "NotReadableError" || name === "AbortError") {
    return "Устройство занято другим приложением. Закройте его и попробуйте снова.";
  }
  return (err && err.message) || "Не удалось получить доступ к устройствам.";
}

function endedMessage(reason) {
  if (reason === "rejected") return "Звонок отклонён";
  if (reason === "timeout") return "Нет ответа";
  if (reason === "error") return "Звонок прерван из-за ошибки";
  return "Звонок завершён";
}

// ---------- Слушатель входящих ----------
function startIncomingListener() {
  stopIncomingListener();
  if (!me) return;
  const q = query(
    collection(db, "calls"),
    where("calleeId", "==", me.uid)
  );
  incomingUnsub = onSnapshot(q, (snap) => {
    if (!me) return;
    let pick = null;
    snap.forEach((d) => {
      const data = d.data();
      if (data.status !== "ringing") return;
      const ts = toMs(data.createdAt);
      if (ts && Date.now() - ts > 90000) return; // устаревший «зависший» вызов
      if (!pick || ts > pick.ts) pick = { id: d.id, data, ts };
    });

    if (!pick) {
      if (incoming && !activeCall) {
        // Звонящий отменил вызов или он истёк по таймауту.
        incoming = null;
        hideIncoming();
      }
      return;
    }
    if (activeCall) return; // уже в звонке — новые игнорируем
    if (incoming && incoming.id === pick.id) {
      incoming.data = pick.data;
      return;
    }
    incoming = pick;
    showIncoming(pick.data);
  }, (err) => console.warn("Входящие звонки:", err));
}

function stopIncomingListener() {
  if (incomingUnsub) {
    incomingUnsub();
    incomingUnsub = null;
  }
  incoming = null;
  hideIncoming();
}

function showIncoming(data) {
  const name = data.callerName || "Пользователь";
  if (incomingName) incomingName.textContent = name;
  if (incomingType) incomingType.textContent = data.withVideo ? "Видеозвонок" : "Аудиозвонок";
  setAvatarElement(incomingAvatar, data.callerAvatar, name, safeColor(data.callerColor, data.callerId));
  window.dispatchEvent(new CustomEvent("arch:call-incoming", {
    detail: {
      name,
      callerName: name,
      withVideo: !!data.withVideo,
      avatarUrl: data.callerAvatar || "",
      color: safeColor(data.callerColor, data.callerId),
    },
  }));
  openModal(incomingModal);
  startRingtone();
  if (incomingTimer) clearTimeout(incomingTimer);
  incomingTimer = setTimeout(() => {
    if (!incoming || activeCall) return;
    const id = incoming.id;
    incoming = null;
    hideIncoming();
    markEnded(id, "timeout");
  }, 50000);
  try {
    if (navigator.vibrate) navigator.vibrate([400, 200, 400]);
  } catch (_) { /* ignore */ }
}

function hideIncoming() {
  if (incomingTimer) {
    clearTimeout(incomingTimer);
    incomingTimer = null;
  }
  closeModal(incomingModal);
  stopRingtone();
  window.dispatchEvent(new CustomEvent("arch:call-incoming-dismiss"));
}

// ---------- Рингтон (Web Audio API) ----------
function startRingtone() {
  stopRingtone();
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    ringCtx = new Ctx();
    const beep = () => {
      if (!ringCtx || ringCtx.state === "closed") return;
      const now = ringCtx.currentTime;
      [0, 0.34].forEach((offset) => {
        const osc = ringCtx.createOscillator();
        const gain = ringCtx.createGain();
        osc.type = "sine";
        osc.frequency.value = 880;
        gain.gain.setValueAtTime(0.0001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.16, now + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.3);
        osc.connect(gain).connect(ringCtx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.32);
      });
    };
    if (ringCtx.state === "suspended") ringCtx.resume().catch(() => {});
    beep();
    ringId = setInterval(beep, 1600);
  } catch (err) {
    console.warn("Рингтон:", err);
  }
}

function stopRingtone() {
  if (ringId) {
    clearInterval(ringId);
    ringId = null;
  }
  if (ringCtx) {
    try {
      if (ringCtx.state !== "closed") ringCtx.close();
    } catch (_) { /* ignore */ }
    ringCtx = null;
  }
}

// ---------- Активное окно звонка ----------
function showActiveUI(name, withVideo, color, avatarUrl) {
  openModal(activeModal);
  if (peerName) peerName.textContent = name;
  setAvatarElement(peerAvatar, avatarUrl, name, color || "#2b5278");
  audioView?.classList.toggle("hidden", !!withVideo);
  remoteVideo?.classList.toggle("hidden", !withVideo);
  btnCam?.classList.toggle("hidden", !withVideo);
  btnMic?.classList.remove("call-ctrl-off");
  btnCam?.classList.remove("call-ctrl-off");
  btnMic?.setAttribute("aria-pressed", "false");
  btnCam?.setAttribute("aria-pressed", "false");
  btnMic?.setAttribute("title", "Выключить микрофон");
  btnCam?.setAttribute("title", "Выключить камеру");
  if (callTimerEl) callTimerEl.textContent = "00:00";
  setStatus("Соединение…");
  window.dispatchEvent(new CustomEvent("arch:call-active", {
    detail: {
      name: name || "Пользователь",
      withVideo: !!withVideo,
      color: color || "#2b5278",
      avatarUrl: avatarUrl || "",
      startedAt: 0,
      muted: false,
    },
  }));
}

function hideActiveUI() {
  closeModal(activeModal);
  if (remoteVideo) {
    remoteVideo.srcObject = null;
    remoteVideo.classList.add("hidden");
  }
  if (localVideo) {
    localVideo.srcObject = null;
    localVideo.classList.add("hidden");
  }
  if (audioView) audioView.classList.add("hidden");
}

function setStatus(text) {
  if (!callStatusEl) return;
  callStatusEl.textContent = text || "";
  callStatusEl.classList.toggle("opacity-0", !text);
}

function updateTimer() {
  if (!callTimerEl) return;
  const total = Math.max(0, Math.floor((Date.now() - callStartedAt) / 1000));
  const mm = String(Math.floor(total / 60)).padStart(2, "0");
  const ss = String(total % 60).padStart(2, "0");
  callTimerEl.textContent = `${mm}:${ss}`;
}

function startTimer() {
  if (timerId) return;
  callStartedAt = Date.now();
  updateTimer();
  timerId = setInterval(updateTimer, 1000);
  const track = localStream ? localStream.getAudioTracks()[0] : null;
  window.dispatchEvent(new CustomEvent("arch:call-connected", {
    detail: {
      startedAt: callStartedAt,
      muted: track ? !track.enabled : false,
    },
  }));
}

function markConnected() {
  if (ringbackActive) {
    stopRingback();
    ringbackActive = false;
  }
  if (!connectedSoundPlayed) {
    connectedSoundPlayed = true;
    playCallConnected();
  }
}

function stopTimer() {
  if (timerId) {
    clearInterval(timerId);
    timerId = null;
  }
}

// ---------- WebRTC ----------
async function setupPeer(callId, ownCandidates) {
  localStream = await navigator.mediaDevices.getUserMedia({
    audio: true,
    video: activeCall && activeCall.withVideo ? true : false,
  });

  pc = new RTCPeerConnection(RTC_CONFIG);

  localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));

  if (localVideo) {
    if (activeCall && activeCall.withVideo) {
      localVideo.srcObject = localStream;
      localVideo.classList.remove("hidden");
      localVideo.play().catch(() => {});
    } else {
      localVideo.srcObject = null;
      localVideo.classList.add("hidden");
    }
  }

  pc.ontrack = (event) => {
    if (remoteVideo) {
      remoteVideo.srcObject = event.streams[0] || new MediaStream([event.track]);
      if (activeCall && activeCall.withVideo) remoteVideo.classList.remove("hidden");
      remoteVideo.play().catch(() => {});
    }
    if (activeCall) {
      startTimer();
      markConnected();
      setStatus("");
    }
  };

  pc.onicecandidate = (event) => {
    if (!event.candidate) return;
    addDoc(
      collection(db, "calls", callId, ownCandidates),
      event.candidate.toJSON()
    ).catch((err) => console.warn("ICE candidate:", err));
  };

  pc.onconnectionstatechange = () => {
    if (!pc || !activeCall) return;
    if (pc.connectionState === "connected") {
      startTimer();
      markConnected();
      setStatus("");
    } else if (pc.connectionState === "failed") {
      finishLocal("Соединение потеряно");
    }
  };
}

// Подписка на кандидатов собеседника. Вызывается только после того,
// как документ звонка создан (иначе rules не смогут прочитать родителя).
function listenRemoteCandidates(callId, remoteCandidates) {
  if (remoteCandUnsub) {
    remoteCandUnsub();
    remoteCandUnsub = null;
  }
  remoteCandUnsub = onSnapshot(
    collection(db, "calls", callId, remoteCandidates),
    (snap) => {
      snap.docChanges().forEach((change) => {
        if (change.type === "added") addRemoteCandidate(change.doc.data());
      });
    },
    (err) => console.warn("ICE candidates:", err)
  );
}

async function addRemoteCandidate(candidate) {
  if (!pc || !candidate) return;
  if (!remoteDescSet) {
    pendingCandidates.push(candidate);
    return;
  }
  try {
    await pc.addIceCandidate(candidate);
  } catch (err) {
    console.warn("addIceCandidate:", err);
  }
}

async function flushCandidates() {
  if (!pc) return;
  const list = pendingCandidates;
  pendingCandidates = [];
  for (const candidate of list) {
    try {
      await pc.addIceCandidate(candidate);
    } catch (err) {
      console.warn("addIceCandidate:", err);
    }
  }
}

async function applyAnswer(answer) {
  if (!pc || remoteDescSet) return;
  remoteDescSet = true; // защита от повторного применения
  try {
    await pc.setRemoteDescription(new RTCSessionDescription(answer));
    await flushCandidates();
    setStatus("Соединение…");
  } catch (err) {
    console.warn("answer:", err);
    finishLocal("Не удалось установить соединение");
  }
}

async function tryAnswer(offer) {
  if (answerStarted || !activeCall || !pc || !localStream) return;
  answerStarted = true;
  const callId = activeCall.id;
  try {
    // Не отвечаем на уже отменённый вызов.
    const check = await getDoc(doc(db, "calls", callId));
    if (!check.exists() || check.data().status === "ended") {
      finishLocal("Звонок завершён");
      return;
    }
    await pc.setRemoteDescription(new RTCSessionDescription(offer));
    remoteDescSet = true;
    await flushCandidates();
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await updateDoc(doc(db, "calls", callId), {
      answer: { type: pc.localDescription.type, sdp: pc.localDescription.sdp },
      status: "connected",
    });
    setStatus("Соединение…");
  } catch (err) {
    console.warn("tryAnswer:", err);
    await abortCall(callId, "Не удалось установить соединение");
  }
}

function attachCallDoc(callId) {
  if (callDocUnsub) {
    callDocUnsub();
    callDocUnsub = null;
  }
  callDocUnsub = onSnapshot(doc(db, "calls", callId), (snap) => {
    if (!activeCall || activeCall.id !== callId) return;
    if (!snap.exists()) {
      finishLocal("Звонок завершён");
      return;
    }
    const data = snap.data();
    if (data.status === "ended") {
      finishLocal(endedMessage(data.endedReason));
      return;
    }
    if (data.status === "connected") markConnected();
    if (activeCall.role === "caller" && data.answer && pc && !remoteDescSet) {
      applyAnswer(data.answer);
    }
    if (activeCall.role === "callee" && data.offer && !answerStarted && pc && localStream) {
      tryAnswer(data.offer);
    }
  }, (err) => console.warn("Звонок:", err));
}

// ---------- Очистка ----------
function cleanupCall(playEnded = false) {
  if (answerTimeout) {
    clearTimeout(answerTimeout);
    answerTimeout = null;
  }
  stopTimer();
  stopRingtone();
  stopRingback();
  ringbackActive = false;
  if (playEnded) playCallEnded();

  if (callDocUnsub) {
    try { callDocUnsub(); } catch (_) { /* ignore */ }
    callDocUnsub = null;
  }
  if (remoteCandUnsub) {
    try { remoteCandUnsub(); } catch (_) { /* ignore */ }
    remoteCandUnsub = null;
  }

  if (localStream) {
    localStream.getTracks().forEach((track) => track.stop());
    localStream = null;
  }

  if (pc) {
    try {
      pc.ontrack = null;
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.close();
    } catch (_) { /* ignore */ }
    pc = null;
  }

  activeCall = null;
  incoming = null;
  remoteDescSet = false;
  answerStarted = false;
  connectedSoundPlayed = false;
  pendingCandidates = [];
  hideActiveUI();
  hideIncoming();
  window.dispatchEvent(new CustomEvent("arch:call-ended"));
}

function finishLocal(message) {
  cleanupCall(true);
  if (message) notify("Звонок", message);
}

async function markEnded(callId, reason) {
  try {
    await updateDoc(doc(db, "calls", callId), {
      status: "ended",
      endedReason: reason,
      endedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn("end call:", err);
  }
}

async function abortCall(callId, message) {
  cleanupCall(true);
  if (callId) await markEnded(callId, "error");
  if (message) notify("Звонок", message);
}

// ---------- Публичное API ----------
export function setCallPeer(info) {
  if (!info || !info.uid) {
    peer = null;
    return;
  }
  peer = {
    uid: info.uid,
    name: info.name || "Пользователь",
    color: info.color || "#2b5278",
    avatarUrl: safeAvatarUrl(info.avatarUrl),
  };
}

// Проверяем настройку users/{peer}.privacy.calls перед созданием звонка.
// "contacts" разрешает звонки только при наличии существующего личного чата.
async function canCallPeer() {
  if (!me || !peer) return false;
  const snap = await getDoc(doc(db, "users", peer.uid));
  const privacy = snap.exists() ? (snap.data().privacy || {}) : {};
  const mode = String(privacy.calls || "all");
  if (mode === "nobody") return false;
  if (mode !== "contacts") return true;
  const dmId = "dm_" + [me.uid, peer.uid].sort().join("_");
  const dm = await getDoc(doc(db, "chats", dmId));
  return dm.exists() && dm.data().type === "dm";
}

export async function startCall(withVideo) {
  if (!me) return;
  if (!peer) {
    notify("Звонок", "Откройте личный чат, чтобы позвонить.");
    return;
  }
  if (activeCall) {
    notify("Звонок", "Вы уже в звонке.");
    return;
  }
  if (incoming) {
    notify("Звонок", "Сначала ответьте на входящий вызов.");
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    notify("Звонок", "Браузер не поддерживает звонки.");
    return;
  }

  try {
    if (!(await canCallPeer())) {
      notify("Звонок", CALL_PRIVACY_BLOCKED);
      return;
    }
  } catch (_) {
    notify("Звонок", "Не удалось проверить настройки звонка.");
    return;
  }

  const callRef = doc(collection(db, "calls"));
  const callId = callRef.id;

  activeCall = { id: callId, role: "caller", withVideo: !!withVideo };
  connectedSoundPlayed = false;
  showActiveUI(peer.name, withVideo, peer.color, peer.avatarUrl);
  setStatus("Вызов…");
  startRingback();
  ringbackActive = true;

  try {
    await setupPeer(callId, "callerCandidates");
  } catch (err) {
    cleanupCall();
    notify("Ошибка звонка", mediaError(err));
    return;
  }

  try {
    await setDoc(callRef, {
      callerId: me.uid,
      callerName: me.name,
      callerColor: me.color || peer.color || "#2b5278",
      callerAvatar: me.avatarUrl || "",
      calleeId: peer.uid,
      calleeName: peer.name,
      calleeAvatar: peer.avatarUrl || "",
      withVideo: !!withVideo,
      status: "ringing",
      offer: null,
      answer: null,
      createdAt: serverTimestamp(),
    });

    listenRemoteCandidates(callId, "calleeCandidates");

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await updateDoc(callRef, {
      offer: { type: pc.localDescription.type, sdp: pc.localDescription.sdp },
    });
    attachCallDoc(callId);

    answerTimeout = setTimeout(() => {
      if (activeCall && activeCall.id === callId && !remoteDescSet) {
        finishLocal("Нет ответа");
        markEnded(callId, "timeout");
      }
    }, RING_TIMEOUT_MS);
  } catch (err) {
    console.warn(err);
    cleanupCall();
    await markEnded(callId, "error");
    if (err && err.code === "permission-denied") {
      notify("Звонок", CALL_PRIVACY_BLOCKED);
    } else {
      notify("Ошибка звонка", "Не удалось начать звонок. Попробуйте ещё раз.");
    }
  }
}

export async function endCall() {
  if (!activeCall) return;
  const call = activeCall;
  cleanupCall(true);
  if (call) await markEnded(call.id, "hangup");
}

export function disposeCalls() {
  stopIncomingListener();
  cleanupCall();
  me = null;
  peer = null;
}

// Публичные обёртки для Dynamic Island (js/island.js).
export async function acceptIncomingCall() {
  return acceptIncoming();
}

export async function rejectIncomingCall() {
  return rejectIncoming();
}

export function toggleCallMic() {
  toggleMic();
}

// ---------- Принятие / отклонение ----------
async function acceptIncoming() {
  const call = incoming;
  if (!call || !me) return;
  const callId = call.id;
  const withVideo = !!call.data.withVideo;

  incoming = null;
  hideIncoming();

  try {
    const snap = await getDoc(doc(db, "calls", callId));
    if (!snap.exists() || snap.data().status !== "ringing") {
      notify("Звонок", "Вызов уже завершён");
      return;
    }

    activeCall = { id: callId, role: "callee", withVideo };
    connectedSoundPlayed = false;
    showActiveUI(
      call.data.callerName || "Пользователь",
      withVideo,
      safeColor(call.data.callerColor, call.data.callerId),
      call.data.callerAvatar
    );

    await setupPeer(callId, "calleeCandidates");
    listenRemoteCandidates(callId, "callerCandidates");
    // Начальный снапшот attachCallDoc сразу передаст offer в tryAnswer.
    attachCallDoc(callId);
  } catch (err) {
    console.warn(err);
    cleanupCall();
    await markEnded(callId, "error");
    notify("Ошибка звонка", err && err.name ? mediaError(err) : "Не удалось принять звонок.");
  }
}

async function rejectIncoming() {
  const call = incoming;
  if (!call) return;
  incoming = null;
  hideIncoming();
  playCallEnded();
  await markEnded(call.id, "rejected");
}

// ---------- Управление микрофоном/камерой ----------
function toggleMic() {
  if (!localStream) return;
  const track = localStream.getAudioTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  btnMic?.classList.toggle("call-ctrl-off", !track.enabled);
  btnMic?.setAttribute("aria-pressed", String(!track.enabled));
  btnMic?.setAttribute("title", track.enabled ? "Выключить микрофон" : "Включить микрофон");
  playMuteToggle(!track.enabled);
  window.dispatchEvent(new CustomEvent("arch:call-muted", {
    detail: { muted: !track.enabled },
  }));
}

function toggleCam() {
  if (!localStream) return;
  const track = localStream.getVideoTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  btnCam?.classList.toggle("call-ctrl-off", !track.enabled);
  btnCam?.setAttribute("aria-pressed", String(!track.enabled));
  btnCam?.setAttribute("title", track.enabled ? "Выключить камеру" : "Включить камеру");
  localVideo?.classList.toggle("hidden", !track.enabled);
}

// ---------- События ----------
btnAccept?.addEventListener("click", acceptIncoming);
btnReject?.addEventListener("click", rejectIncoming);
btnMic?.addEventListener("click", toggleMic);
btnCam?.addEventListener("click", toggleCam);
btnEnd?.addEventListener("click", () => endCall());

// Кнопка завершения звонка в Dynamic Island.
window.addEventListener("arch:call-hangup-request", () => {
  endCall();
});

// Горячая клавиша M — мгновенный мут микрофона во время звонка.
document.addEventListener("keydown", (e) => {
  if (!activeCall || e.code !== "KeyM" || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  const tag = t && t.tagName ? t.tagName.toLowerCase() : "";
  if (tag === "input" || tag === "textarea" || tag === "select" || (t && t.isContentEditable)) return;
  e.preventDefault();
  toggleMic();
});

// app.js передаёт актуальные имя/цвет/аватар профиля.
window.addEventListener("arch:me", (e) => {
  if (!me) return;
  const d = e.detail || {};
  if (d.uid && d.uid !== me.uid) return;
  if (d.name) me.name = d.name;
  if (d.color) me.color = d.color;
  me.avatarUrl = safeAvatarUrl(d.avatarUrl);
});

window.addEventListener("arch:auth", (e) => {
  const user = e.detail && e.detail.user;
  if (!user) return;
  if (me && me.uid === user.uid) return;
  me = { uid: user.uid, name: user.displayName || "Пользователь", color: "", avatarUrl: "" };
  startIncomingListener();
});

window.addEventListener("arch:unauth", () => {
  disposeCalls();
});

window.addEventListener("beforeunload", () => {
  if (!activeCall) return;
  try {
    markEnded(activeCall.id, "hangup");
  } catch (_) { /* ignore */ }
});

// Страховка: сессия Firebase могла восстановиться раньше подписки.
if (auth.currentUser) {
  window.dispatchEvent(
    new CustomEvent("arch:auth", { detail: { user: auth.currentUser } })
  );
}
