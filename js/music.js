// Музыка: плейлисты, встроенный плеер и 3-полосный эквалайзер.
// Ссылочные плейлисты сохраняются в users/{uid}.playlists и localStorage.
// Локальные файлы живут только в текущей сессии (URL.createObjectURL).

import { auth, db } from "./auth.js";
import { doc, getDoc, setDoc } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import { openModal, closeModal } from "./utils.js";

const $ = (id) => document.getElementById(id);

const LS_KEY = "arch_music_playlists";
const MAX_PLAYLISTS = 50;
const MAX_TRACKS = 200;

let cfg = {
  onSendToChat: null,
  toast: () => {},
};

let uid = null;
let playlists = [];
let wired = false;

let currentTrack = null;
let queue = [];
let queueIndex = -1;

let audio = null;
let eq = null;
let eqDisabled = false;
const fallbackTried = new Set();

let preset = "normal";
let lastEmit = 0;
let panelSeeking = false;
let saveTimer = null;

const PRESETS = {
  normal: { bass: 0, mid: 0, treble: 0, gain: 0.92 },
  bass: { bass: 11, mid: -1, treble: 1.5, gain: 0.88 },
  vocal: { bass: -4, mid: 6, treble: 2, gain: 0.92 },
};

// ---------- Утилиты ----------
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function genId(prefix) {
  return prefix + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
}

function fmtTime(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m + ":" + String(s).padStart(2, "0");
}

function isHttpUrl(u) {
  try {
    const url = new URL(String(u));
    return url.protocol === "http:" || url.protocol === "https:";
  } catch (_) {
    return false;
  }
}

function isAudioUrl(u) {
  if (!isHttpUrl(u)) return false;
  try {
    const url = new URL(String(u));
    return /\.(mp3|ogg|wav|m4a)$/i.test(url.pathname);
  } catch (_) {
    return false;
  }
}

function normalizeTrack(t) {
  if (!t || typeof t !== "object") return null;
  const url = String(t.url || "");
  if (!/^(https?:\/\/|blob:|data:audio\/)/i.test(url)) return null;
  return {
    id: String(t.id || genId("tr")),
    title: String(t.title || "Трек").slice(0, 120),
    artist: String(t.artist || "").slice(0, 120),
    url,
    local: !!t.local || /^(blob:|data:audio\/)/i.test(url),
  };
}

function sanitizePlaylists(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((p) => p && typeof p === "object")
    .slice(0, MAX_PLAYLISTS)
    .map((p, i) => ({
      id: String(p.id || genId("pl") + i),
      name: String(p.name || "Плейлист").slice(0, 40),
      tracks: Array.isArray(p.tracks)
        ? p.tracks.map(normalizeTrack).filter(Boolean).slice(0, MAX_TRACKS)
        : [],
    }));
}

// ---------- Сохранение ----------
function serialize() {
  return playlists.map((p) => ({
    id: p.id,
    name: p.name,
    tracks: p.tracks
      .filter((t) => !t.local && isHttpUrl(t.url))
      .map((t) => ({ id: t.id, title: t.title, artist: t.artist, url: t.url })),
  }));
}

function saveLocalOnly() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(serialize()));
  } catch (_) { /* приватный режим */ }
}

function save() {
  saveLocalOnly();
  if (!uid) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    setDoc(doc(db, "users", uid), { playlists: serialize() }, { merge: true }).catch((err) => {
      console.warn("Музыка: сохранение", err);
    });
  }, 500);
}

function loadLocal() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || "[]");
    if (Array.isArray(raw) && raw.length) playlists = sanitizePlaylists(raw);
  } catch (_) { /* ignore */ }
}

async function loadRemote() {
  if (!uid) return;
  try {
    const snap = await getDoc(doc(db, "users", uid));
    if (!snap.exists()) return;
    const remote = snap.data().playlists;
    if (!Array.isArray(remote) || !remote.length) return;
    const sessionLocal = [];
    playlists.forEach((p) => p.tracks.forEach((t) => {
      if (t.local) sessionLocal.push({ pid: p.id, track: t });
    }));
    const merged = sanitizePlaylists(remote);
    sessionLocal.forEach(({ pid, track }) => {
      const target = merged.find((p) => p.id === pid) || merged[0];
      if (target) target.tracks.push(track);
    });
    playlists = merged;
    saveLocalOnly();
    renderPlaylists();
  } catch (err) {
    console.warn("Музыка: загрузка", err);
  }
}

// ---------- Аудио и эквалайзер ----------
function createAudio() {
  const a = new Audio();
  a.preload = "metadata";
  a.addEventListener("play", () => { emitState(); });
  a.addEventListener("pause", () => { emitState(); });
  a.addEventListener("ended", onAudioEnded);
  a.addEventListener("timeupdate", onAudioTime);
  a.addEventListener("loadedmetadata", () => emitState());
  a.addEventListener("error", onAudioError);
  return a;
}

function ensureEq() {
  if (eq || eqDisabled || !audio) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) { eqDisabled = true; return; }
  try {
    const ctx = new Ctx();
    const source = ctx.createMediaElementSource(audio);
    const bass = ctx.createBiquadFilter();
    bass.type = "lowshelf";
    bass.frequency.value = 60;
    const mid = ctx.createBiquadFilter();
    mid.type = "peaking";
    mid.frequency.value = 1000;
    mid.Q.value = 0.9;
    const treble = ctx.createBiquadFilter();
    treble.type = "highshelf";
    treble.frequency.value = 10000;
    const gain = ctx.createGain();
    source.connect(bass);
    bass.connect(mid);
    mid.connect(treble);
    treble.connect(gain);
    gain.connect(ctx.destination);
    eq = { ctx, source, bass, mid, treble, gain };
    applyPreset();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
  } catch (err) {
    eqDisabled = true;
    eq = null;
  }
}

function applyPreset() {
  if (!eq) return;
  const p = PRESETS[preset] || PRESETS.normal;
  try {
    eq.bass.gain.value = p.bass;
    eq.mid.gain.value = p.mid;
    eq.treble.gain.value = p.treble;
    eq.gain.gain.value = p.gain;
  } catch (_) { /* контекст мог быть закрыт */ }
}

function onAudioTime() {
  const now = Date.now();
  if (now - lastEmit < 180) {
    renderSeek();
    return;
  }
  emitState();
}

function onAudioEnded() {
  if (queue.length > 1) {
    queueIndex = (queueIndex + 1) % queue.length;
    loadCurrent();
    return;
  }
  emitState();
}

function onAudioError() {
  const track = currentTrack;
  if (!track) return;
  const remote = isHttpUrl(track.url);
  if (remote && !eqDisabled && !fallbackTried.has(track.url)) {
    // CORS не дал подключить Web Audio — играем напрямую, без эквалайзера.
    fallbackTried.add(track.url);
    eqDisabled = true;
    eq = null;
    const plain = createAudio();
    plain.src = track.url;
    audio = plain;
    plain.play().catch(() => cfg.toast("Музыка", "Не удалось воспроизвести трек."));
    return;
  }
  if (!fallbackTried.has(track.url)) {
    fallbackTried.add(track.url);
    cfg.toast("Музыка", "Не удалось воспроизвести трек.");
  }
}

function loadCurrent() {
  const track = queue[queueIndex];
  if (!track) return;
  currentTrack = track;
  if (!audio) audio = createAudio();
  try { audio.pause(); } catch (_) { /* ignore */ }
  const remote = isHttpUrl(track.url);
  try {
    if (remote && !eqDisabled) audio.crossOrigin = "anonymous";
    else audio.removeAttribute("crossorigin");
  } catch (_) { /* ignore */ }
  audio.src = track.url;
  if (!eqDisabled) ensureEq();
  if (eq) {
    try {
      if (eq.ctx.state === "suspended") eq.ctx.resume().catch(() => {});
    } catch (_) { /* ignore */ }
  }
  const p = audio.play();
  if (p && typeof p.catch === "function") p.catch(() => { /* error handler */ });
  renderPlaylists();
  emitState();
}

function stopPlayback() {
  if (audio) {
    try {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    } catch (_) { /* ignore */ }
  }
  currentTrack = null;
  queue = [];
  queueIndex = -1;
}

// ---------- Состояние для острова и панели ----------
function emitState() {
  const dur = audio && Number.isFinite(audio.duration) ? audio.duration : 0;
  const cur = audio ? Number(audio.currentTime) || 0 : 0;
  const playing = !!(audio && !audio.paused && !audio.ended);
  lastEmit = Date.now();
  renderNow();
  window.dispatchEvent(new CustomEvent("arch:music-state", {
    detail: {
      hasTrack: !!currentTrack,
      playing,
      title: currentTrack ? currentTrack.title : "",
      artist: currentTrack ? currentTrack.artist : "",
      current: cur,
      duration: dur,
      bassBoost: preset === "bass",
      preset,
    },
  }));
}

function renderSeek() {
  const seek = $("music-seek");
  if (!seek || panelSeeking) return;
  const dur = audio && Number.isFinite(audio.duration) ? audio.duration : 0;
  const cur = audio ? Number(audio.currentTime) || 0 : 0;
  seek.value = dur > 0 ? String(Math.round((cur / dur) * 1000)) : "0";
  const time = $("music-now-time");
  if (time) time.textContent = fmtTime(cur) + " / " + fmtTime(dur);
}

function renderNow() {
  const title = $("music-now-title");
  const artist = $("music-now-artist");
  const play = $("music-play");
  const eqEl = $("music-now-eq");
  const bassBtn = $("music-bass");
  const dur = audio && Number.isFinite(audio.duration) ? audio.duration : 0;
  const cur = audio ? Number(audio.currentTime) || 0 : 0;
  const playing = !!(audio && !audio.paused && !audio.ended);

  if (title) title.textContent = currentTrack ? currentTrack.title : "Ничего не играет";
  if (artist) artist.textContent = currentTrack ? (currentTrack.artist || "Неизвестный исполнитель") : "";
  if (play) {
    play.textContent = playing ? "⏸" : "▶";
    play.setAttribute("aria-label", playing ? "Пауза" : "Играть");
    play.setAttribute("title", playing ? "Пауза" : "Играть");
  }
  if (eqEl) eqEl.classList.toggle("paused", !playing);
  if (bassBtn) {
    bassBtn.classList.toggle("active", preset === "bass");
    bassBtn.setAttribute("aria-pressed", preset === "bass" ? "true" : "false");
  }
  renderSeek();
  const time = $("music-now-time");
  if (time) time.textContent = fmtTime(cur) + " / " + fmtTime(dur);
  updatePresetUI();
}

function updatePresetUI() {
  document.querySelectorAll("[data-eq-preset]").forEach((btn) => {
    const active = btn.dataset.eqPreset === preset;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

// ---------- Публичное управление ----------
export function playTrack(track, opts = {}) {
  if (!track) return;
  if (Array.isArray(opts.queue) && opts.queue.length) {
    queue = opts.queue.map(normalizeTrack).filter(Boolean);
    queueIndex = Math.max(0, Math.min(queue.length - 1, Number(opts.index) || 0));
  } else {
    const t = normalizeTrack(track);
    if (!t) return;
    queue = [t];
    queueIndex = 0;
  }
  if (!queue.length) return;
  loadCurrent();
}

export function musicToggle() {
  if (!currentTrack) {
    const first = firstPlayable();
    if (first) playTrack(first.track, { queue: first.queue, index: first.index });
    return;
  }
  if (!audio) return;
  if (audio.paused) {
    audio.play().catch(() => {});
  } else {
    audio.pause();
  }
}

export function musicNext() {
  if (!queue.length) return;
  queueIndex = (queueIndex + 1) % queue.length;
  loadCurrent();
}

export function musicPrev() {
  if (!queue.length) return;
  queueIndex = (queueIndex - 1 + queue.length) % queue.length;
  loadCurrent();
}

export function musicSeek(ratio) {
  if (!audio) return;
  const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
  if (!dur) return;
  const r = Math.max(0, Math.min(1, Number(ratio) || 0));
  try { audio.currentTime = r * dur; } catch (_) { return; }
  emitState();
}

export function musicToggleBass() {
  preset = preset === "bass" ? "normal" : "bass";
  applyPreset();
  renderNow();
  emitState();
}

function firstPlayable() {
  for (const p of playlists) {
    if (p.tracks.length) return { track: p.tracks[0], queue: p.tracks, index: 0 };
  }
  if (queue.length) return { track: queue[0], queue, index: 0 };
  return null;
}

// ---------- Карточка трека в сообщении ----------
export function musicCardHtml(m) {
  const t = m && m.musicTrack;
  if (!t || typeof t !== "object") return "";
  const url = String(t.url || "");
  if (!isHttpUrl(url)) return "";
  const title = String(t.title || "Трек").slice(0, 120);
  const artist = String(t.artist || "Неизвестный исполнитель").slice(0, 120);
  return `<button type="button" class="music-card" data-music-url="${esc(url)}" data-music-title="${esc(title)}" data-music-artist="${esc(artist)}">
    <span class="music-card-icon" aria-hidden="true">▶</span>
    <span class="music-card-info">
      <span class="music-card-title">${esc(title)}</span>
      <span class="music-card-artist">${esc(artist)}</span>
    </span>
    <span class="music-card-action">Включить</span>
  </button>`;
}

// ---------- Плейлисты ----------
function playlistHtml(p) {
  const tracks = p.tracks.length
    ? p.tracks.map(trackHtml).join("")
    : '<div class="music-track-empty">Нет треков</div>';
  return `<div class="music-playlist" data-playlist-id="${esc(p.id)}">
    <div class="music-playlist-head">
      <span class="music-playlist-name">${esc(p.name)}</span>
      <span class="music-playlist-count">${p.tracks.length}</span>
      <button type="button" class="music-icon-btn music-playlist-del" data-action="delete-playlist" title="Удалить плейлист" aria-label="Удалить плейлист">✕</button>
    </div>
    <div class="music-track-list">${tracks}</div>
  </div>`;
}

function trackHtml(t) {
  const local = !!t.local;
  return `<div class="music-track${local ? " music-track-local" : ""}" data-track-id="${esc(t.id)}">
    <button type="button" class="music-icon-btn music-track-play" data-action="play-track" title="Играть" aria-label="Играть">▶</button>
    <div class="music-track-info">
      <div class="music-track-title">${esc(t.title)}</div>
      <div class="music-track-artist">${esc(t.artist || (local ? "Локальный файл" : "Неизвестный исполнитель"))}</div>
    </div>
    <button type="button" class="music-icon-btn music-track-send" data-action="send-track" title="${local ? "Локальный файл нельзя отправить" : "Отправить в чат"}" aria-label="Отправить в чат">↗</button>
    <button type="button" class="music-icon-btn music-track-del" data-action="delete-track" title="Удалить" aria-label="Удалить">✕</button>
  </div>`;
}

function renderPlaylists() {
  const host = $("music-playlists");
  const select = $("music-target-playlist");
  if (host) {
    host.innerHTML = playlists.length
      ? playlists.map(playlistHtml).join("")
      : '<p class="music-empty">Плейлистов пока нет. Создайте первый.</p>';
  }
  if (select) {
    const prev = select.value;
    select.innerHTML = playlists.length
      ? playlists.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")
      : '<option value="">Сначала создайте плейлист</option>';
    if (playlists.some((p) => p.id === prev)) select.value = prev;
    select.disabled = !playlists.length;
  }
}

function currentTargetPlaylist() {
  const sel = $("music-target-playlist");
  return sel && sel.value ? playlists.find((p) => p.id === sel.value) : null;
}

function addPlaylist() {
  const input = $("music-new-name");
  const name = (input && input.value ? input.value : "").trim();
  if (!name) { setStatus("Введите название плейлиста.", true); return; }
  if (playlists.length >= MAX_PLAYLISTS) { setStatus("Достигнут лимит плейлистов.", true); return; }
  const p = { id: genId("pl"), name: name.slice(0, 40), tracks: [] };
  playlists.push(p);
  save();
  renderPlaylists();
  const sel = $("music-target-playlist");
  if (sel) sel.value = p.id;
  if (input) input.value = "";
  setStatus("Плейлист создан.", false);
}

function removePlaylist(id) {
  const idx = playlists.findIndex((p) => p.id === id);
  if (idx < 0) return;
  playlists[idx].tracks.forEach(revokeLocal);
  playlists.splice(idx, 1);
  save();
  renderPlaylists();
}

function removeTrack(playlistId, trackId) {
  const p = playlists.find((x) => x.id === playlistId);
  if (!p) return;
  const idx = p.tracks.findIndex((t) => t.id === trackId);
  if (idx < 0) return;
  revokeLocal(p.tracks[idx]);
  p.tracks.splice(idx, 1);
  save();
  renderPlaylists();
}

function revokeLocal(t) {
  if (t && t.local && String(t.url).startsWith("blob:")) {
    try { URL.revokeObjectURL(t.url); } catch (_) { /* ignore */ }
  }
}

function addTrackByUrl() {
  const p = currentTargetPlaylist();
  if (!p) { setStatus("Сначала создайте плейлист.", true); return; }
  if (p.tracks.length >= MAX_TRACKS) { setStatus("В плейлисте слишком много треков.", true); return; }
  const title = ($("music-track-title")?.value || "").trim();
  const artist = ($("music-track-artist")?.value || "").trim();
  const url = ($("music-track-url")?.value || "").trim();
  if (!title) { setStatus("Укажите название трека.", true); return; }
  if (!isAudioUrl(url)) {
    setStatus("Ссылка должна вести на файл .mp3, .ogg, .wav или .m4a.", true);
    return;
  }
  p.tracks.push({ id: genId("tr"), title: title.slice(0, 120), artist: artist.slice(0, 120), url, local: false });
  save();
  renderPlaylists();
  if ($("music-track-title")) $("music-track-title").value = "";
  if ($("music-track-artist")) $("music-track-artist").value = "";
  if ($("music-track-url")) $("music-track-url").value = "";
  setStatus("Трек добавлен.", false);
}

function addLocalFiles(fileList) {
  const files = [...(fileList || [])].filter((f) =>
    f && (String(f.type || "").startsWith("audio/") || /\.(mp3|ogg|wav|m4a|aac|flac)$/i.test(f.name || ""))
  );
  if (!files.length) {
    setStatus("Выберите аудиофайлы (.mp3, .ogg, .wav, .m4a).", true);
    return;
  }
  let p = currentTargetPlaylist();
  if (!p) {
    p = { id: genId("pl"), name: "Локальные", tracks: [] };
    playlists.push(p);
    renderPlaylists();
  }
  files.forEach((f) => {
    if (p.tracks.length >= MAX_TRACKS) return;
    let url = "";
    try { url = URL.createObjectURL(f); } catch (_) { return; }
    p.tracks.push({
      id: genId("tr"),
      title: String(f.name || "Трек").replace(/\.[^.]+$/, "").slice(0, 120),
      artist: "Локальный файл",
      url,
      local: true,
    });
  });
  save();
  renderPlaylists();
  setStatus("Добавлено файлов: " + files.length + ". Они доступны до перезагрузки.", false);
  const input = $("music-track-file");
  if (input) input.value = "";
}

function sendTrack(t) {
  if (!t) return;
  if (t.local || !isHttpUrl(t.url)) {
    cfg.toast("Музыка", "Отправить в чат можно только трек по ссылке.");
    return;
  }
  if (typeof cfg.onSendToChat === "function") {
    cfg.onSendToChat({ title: t.title, artist: t.artist, url: t.url });
  }
}

function setStatus(text, isError) {
  const el = $("music-status");
  if (!el) return;
  el.textContent = text || "";
  el.classList.toggle("hidden", !text);
  el.classList.toggle("text-red-400", !!isError);
  el.classList.toggle("text-emerald-400", !!text && !isError);
}

// ---------- Инициализация ----------
export function initMusic(options = {}) {
  cfg = { ...cfg, ...options };
  if (wired) return;
  wired = true;

  loadLocal();
  renderPlaylists();
  if (!audio) audio = createAudio();

  $("nav-music")?.addEventListener("click", openMusicPanel);
  $("music-close")?.addEventListener("click", closeMusicPanel);
  $("music-modal")?.addEventListener("click", (e) => {
    if (e.target === $("music-modal")) closeMusicPanel();
  });

  $("music-create-playlist")?.addEventListener("click", addPlaylist);
  $("music-new-name")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); addPlaylist(); }
  });
  $("music-add-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    addTrackByUrl();
  });
  $("music-track-file")?.addEventListener("change", (e) => addLocalFiles(e.target.files));

  $("music-play")?.addEventListener("click", musicToggle);
  $("music-prev")?.addEventListener("click", musicPrev);
  $("music-next")?.addEventListener("click", musicNext);
  $("music-bass")?.addEventListener("click", musicToggleBass);

  const seek = $("music-seek");
  seek?.addEventListener("pointerdown", () => { panelSeeking = true; });
  seek?.addEventListener("input", () => { panelSeeking = true; });
  seek?.addEventListener("change", () => {
    musicSeek(Number(seek.value) / 1000);
    panelSeeking = false;
  });
  seek?.addEventListener("pointerup", () => { panelSeeking = false; });

  $("music-eq-presets")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-eq-preset]");
    if (!btn) return;
    preset = btn.dataset.eqPreset || "normal";
    applyPreset();
    renderNow();
    emitState();
  });

  $("music-playlists")?.addEventListener("click", (e) => {
    const actionEl = e.target.closest("[data-action]");
    if (!actionEl) return;
    const playlistEl = e.target.closest(".music-playlist");
    if (!playlistEl) return;
    const p = playlists.find((x) => x.id === playlistEl.dataset.playlistId);
    if (!p) return;
    const action = actionEl.dataset.action;
    if (action === "delete-playlist") { removePlaylist(p.id); return; }
    const trackEl = e.target.closest(".music-track");
    const t = trackEl ? p.tracks.find((x) => x.id === trackEl.dataset.trackId) : null;
    if (!t) return;
    if (action === "play-track") playTrack(t, { queue: p.tracks, index: p.tracks.indexOf(t) });
    else if (action === "send-track") sendTrack(t);
    else if (action === "delete-track") removeTrack(p.id, t.id);
  });

  renderNow();
  updatePresetUI();
  emitState();

  window.addEventListener("arch:auth", (e) => {
    const u = e.detail && e.detail.user;
    if (!u || u.uid === uid) return;
    uid = u.uid;
    loadRemote();
  });
  window.addEventListener("arch:unauth", () => {
    uid = null;
    stopPlayback();
    playlists.forEach((p) => p.tracks.forEach(revokeLocal));
    playlists = [];
    renderPlaylists();
    renderNow();
    emitState();
  });
}

export function openMusicPanel() {
  const modal = $("music-modal");
  if (!modal) return;
  renderPlaylists();
  renderNow();
  updatePresetUI();
  openModal(modal);
}

export function closeMusicPanel() {
  const modal = $("music-modal");
  if (modal) closeModal(modal);
}
