const CACHE_NAME = "archmessenger-v11";
const ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./manifest.json",
  "./icon.svg",
  "./js/firebase.js",
  "./js/auth.js",
  "./js/utils.js",
  "./js/sound.js",
  "./js/calls.js",
  "./js/groups.js",
  "./js/voice.js",
  "./js/admin.js",
  "./js/music.js",
  "./js/island.js",
  "./js/notifications.js",
  "./js/app.js",
  "https://cdn.tailwindcss.com",
  "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap",
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        ASSETS.map((url) =>
          cache.add(url).catch((err) => console.warn("SW: пропущен ресурс", url, err))
        )
      )
    )
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches.keys().then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
      ),
    ])
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Пропускаем мимо все запросы к Firebase, Google APIs, TURN/STUN и любые не-GET запросы
  if (url.origin !== self.location.origin || event.request.method !== "GET") {
    return;
  }

  // Навигацию всегда пробуем взять из сети, чтобы обновления
  // index.html подхватывались сразу; офлайн — из кэша.
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request).catch(() => caches.match("./index.html"))
    );
    return;
  }

  // Для локальных скриптов/стилей: сначала сеть (чтобы обновления сразу доходили), при офлайне — кэш
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
