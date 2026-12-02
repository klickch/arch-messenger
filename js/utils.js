// Сжатие изображения в браузере через HTML5 Canvas.
// Возвращает base64 (data URL) JPEG для прямого хранения в Firestore.
export function compressImage(file, { maxWidth = 800, quality = 0.7 } = {}) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        if (width > maxWidth) {
          height = Math.round(height * (maxWidth / width));
          width = maxWidth;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = () => reject(new Error("Не удалось прочитать изображение"));
      img.src = event.target.result;
    };
    reader.onerror = () => reject(new Error("Ошибка чтения файла"));
    reader.readAsDataURL(file);
  });
}

// ===== Аватарки =====

const AVATAR_MAX_BYTES = 40 * 1024;
const SVG_MAX_BYTES = 60 * 1024;
const AVATAR_URL_RE = /^(data:image\/(?:png|jpe?g|webp|gif|svg\+xml)(?:;[^,]*)?,|https?:\/\/)/i;

export function safeAvatarUrl(url) {
  const s = String(url || "").trim();
  return AVATAR_URL_RE.test(s) ? s : "";
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function initialOf(name) {
  return String(name || "?").trim().charAt(0).toUpperCase() || "?";
}

// HTML-строка аватарки: картинка или цветной круг с инициалом.
export function avatarHtml(url, name, color, className = "") {
  const safe = safeAvatarUrl(url);
  const bg = color || "#2b5278";
  if (safe) {
    return `<span class="${className} avatar-has-img" style="background:${escapeHtml(bg)}"><img class="avatar-img" src="${escapeHtml(safe)}" alt="" loading="lazy" referrerpolicy="no-referrer"></span>`;
  }
  return `<span class="${className}" style="background:${escapeHtml(bg)}">${escapeHtml(initialOf(name))}</span>`;
}

// Заполняет существующий DOM-элемент картинкой или инициалом.
export function setAvatarElement(el, url, name, color) {
  if (!el) return;
  const safe = safeAvatarUrl(url);
  el.style.background = color || "#2b5278";
  if (safe) {
    let img = el.querySelector(":scope > img.avatar-img");
    if (!img) {
      img = document.createElement("img");
      img.className = "avatar-img";
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      el.appendChild(img);
    }
    if (img.getAttribute("src") !== safe) img.src = safe;
    [...el.childNodes].forEach((n) => { if (n !== img) n.remove(); });
    el.classList.add("avatar-has-img");
  } else {
    const img = el.querySelector(":scope > img.avatar-img");
    if (img) img.remove();
    el.classList.remove("avatar-has-img");
    el.textContent = initialOf(name);
  }
}

function readFileDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result);
    reader.onerror = () => reject(new Error("Ошибка чтения файла"));
    reader.readAsDataURL(file);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Не удалось прочитать изображение"));
    img.src = src;
  });
}

function canvasHasAlpha(ctx, size) {
  try {
    const data = ctx.getImageData(0, 0, size, size).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 255) return true;
    }
  } catch (_) { /* считаем, что прозрачности нет */ }
  return false;
}

function drawSquare(img, size) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  const iw = img.width || size;
  const ih = img.height || size;
  const side = Math.min(iw, ih);
  const sx = (iw - side) / 2;
  const sy = (ih - side) / 2;
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
  return { canvas, ctx };
}

function encodeRaster(canvas, hasAlpha, quality) {
  // PNG сохраняет прозрачность без потерь; WebP — компактнее и тоже
  // поддерживает альфа-канал. JPEG используем только как крайний вариант.
  if (hasAlpha && quality >= 0.8) return canvas.toDataURL("image/png");
  return canvas.toDataURL("image/webp", quality);
}

export async function processAvatarFile(file) {
  if (!file) throw new Error("Файл не выбран");
  const type = String(file.type || "").toLowerCase();
  const name = String(file.name || "").toLowerCase();
  if (type === "image/svg+xml" || name.endsWith(".svg")) {
    return processSvgAvatar(file);
  }
  if (!/^image\/(png|jpe?g|webp)$/.test(type)) {
    throw new Error("Поддерживаются PNG, JPG, WebP и SVG");
  }

  const dataUrl = await readFileDataUrl(file);
  const img = await loadImage(dataUrl);
  const size = 160;
  let { canvas, ctx } = drawSquare(img, size);
  const hasAlpha = canvasHasAlpha(ctx, size);

  let url = encodeRaster(canvas, hasAlpha, 0.82);
  if (url.length > AVATAR_MAX_BYTES) url = encodeRaster(canvas, hasAlpha, 0.72);
  if (url.length > AVATAR_MAX_BYTES) url = encodeRaster(canvas, hasAlpha, 0.62);
  if (url.length > AVATAR_MAX_BYTES && !hasAlpha) {
    url = canvas.toDataURL("image/jpeg", 0.82);
  }
  if (url.length > AVATAR_MAX_BYTES) {
    ({ canvas, ctx } = drawSquare(img, 128));
    url = encodeRaster(canvas, hasAlpha, 0.68);
  }
  if (url.length > AVATAR_MAX_BYTES) {
    ({ canvas, ctx } = drawSquare(img, 96));
    url = encodeRaster(canvas, hasAlpha, 0.6);
  }
  if (url.length > AVATAR_MAX_BYTES) {
    throw new Error("Не удалось уменьшить аватарку до 40 КБ");
  }
  return url;
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

async function processSvgAvatar(file) {
  if (file.size > SVG_MAX_BYTES) {
    throw new Error("SVG-файл должен быть не больше 60 КБ");
  }
  let text = await file.text();
  text = text
    .replace(/<\s*script\b[\s\S]*?<\s*\/\s*script\s*>/gi, "")
    .replace(/<\s*script\b[^>]*\/?\s*>/gi, "")
    .replace(/<\s*foreignObject\b[\s\S]*?<\s*\/\s*foreignObject\s*>/gi, "")
    .replace(/<\s*iframe\b[\s\S]*?<\s*\/\s*iframe\s*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(?:xlink:)?href\s*=\s*("|')\s*(?:javascript:|https?:|\/\/)[^"']*\1/gi, "")
    .replace(/javascript\s*:/gi, "")
    .replace(/@import[^;]+;?/gi, "")
    .replace(/url\(\s*(['"]?)(?:https?:|\/\/)[^)]*\)/gi, "none");

  if (!/<\s*svg[\s>]/i.test(text)) throw new Error("Файл не похож на SVG");
  const url = "data:image/svg+xml;base64," + utf8ToBase64(text);
  if (url.length > 120 * 1024) throw new Error("SVG слишком большой после обработки");
  return url;
}

// ===== Модальные окна с анимацией =====

function reducedMotion() {
  return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

export function openModal(el) {
  if (!el) return;
  if (el._modalCloseTimer) {
    clearTimeout(el._modalCloseTimer);
    el._modalCloseTimer = null;
  }
  el.classList.remove("hidden", "modal-closing", "modal-opening");
  void el.offsetWidth;
  el.classList.add("modal-opening");
  if (el._modalOpenTimer) clearTimeout(el._modalOpenTimer);
  el._modalOpenTimer = setTimeout(() => {
    el.classList.remove("modal-opening");
    el._modalOpenTimer = null;
  }, 220);
}

export function closeModal(el, done) {
  if (!el) { if (done) done(); return; }
  if (el.classList.contains("hidden")) { if (done) done(); return; }
  if (el._modalCloseTimer) clearTimeout(el._modalCloseTimer);
  el.classList.remove("modal-opening");
  el.classList.add("modal-closing");
  const delay = reducedMotion() ? 0 : 180;
  el._modalCloseTimer = setTimeout(() => {
    el.classList.add("hidden");
    el.classList.remove("modal-closing");
    el._modalCloseTimer = null;
    if (done) done();
  }, delay);
}

export function hideModalNow(el) {
  if (!el) return;
  if (el._modalCloseTimer) clearTimeout(el._modalCloseTimer);
  if (el._modalOpenTimer) clearTimeout(el._modalOpenTimer);
  el._modalCloseTimer = null;
  el._modalOpenTimer = null;
  el.classList.remove("modal-closing", "modal-opening");
  el.classList.add("hidden");
}
