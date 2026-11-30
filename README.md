# ArchMessenger

Современный, быстрый и лёгкий веб-мессенджер (PWA) на чистом HTML + Vanilla JS (ES-модули) + Firebase (Authentication + Cloud Firestore). Разработан для хостинга на **GitHub Pages** без каких-либо сборщиков — нет Webpack, Vite, Node.js и npm. Просто загрузите файлы в репозиторий, и всё заработает.

## Стек
- HTML5, Vanilla JS (ES-модули)
- Firebase SDK v10+ через CDN `https://www.gstatic.com/firebasejs/10.13.2/...` (Authentication, Cloud Firestore)
- Tailwind CSS через CDN `https://cdn.tailwindcss.com`
- PWA: `manifest.json`, векторная иконка `icon.svg`, `service-worker.js`

## Структура проекта
```
ArchMessenger/
├── index.html
├── manifest.json
├── icon.svg
├── service-worker.js
├── config.js
├── firestore.rules
├── README.md
├── style.css
└── js/
    ├── firebase.js   # инициализация Firebase (auth, db)
    ├── auth.js       # вход, регистрация с инвайт-кодом, выход, статус
    ├── utils.js      # сжатие картинки через Canvas → base64
    ├── sound.js      # звук через Web Audio API
    └── app.js        # чаты, сообщения, real-time, уведомления
```

## Быстрый старт

### 1. Создайте проект Firebase
1. Откройте [Firebase Console](https://console.firebase.google.com/) и создайте проект.
2. **Authentication**: включите способ входа «Электронная почта/Пароль» (Email/Password).
3. **Cloud Firestore**: создайте базу данных. Сначала можно в тестовом режиме, затем опубликуйте правила из файла `firestore.rules`.

### 2. Настройте `config.js`
Откройте `config.js` и вставьте данные своего веб-приложения Firebase
(Project settings → Общие → Ваши приложения → Config для веб):

```js
export const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "your-project.firebaseapp.com",
  projectId: "your-project-id",
  storageBucket: "your-project.appspot.com",
  messagingSenderId: "...",
  appId: "..."
};

export const INVITE_CODE = "arch2026";
```

### 3. Опубликуйте правила Firestore
В консоли Firebase → Firestore Database → Rules вставьте содержимое `firestore.rules` и нажмите **Publish**.

### 4. Локальный запуск
Просто откройте `index.html` в браузере или используйте любой статический сервер (например, расширение Live Server в VS Code). Все путиrelative (`./`), поэтому работает и в корне, и в подпапке.

### 5. Деплой на GitHub Pages
1. Создайте репозиторий на GitHub и загрузите все файлы проекта.
2. Перейдите в **Settings → Pages** → Build and deployment → Source и выберите ветку (main/master) и папку `/ (root)` (или `/docs`).
3. Дождитесь сборки. Сайт будет доступен по адресу `https://<пользователь>.github.io/<репозиторий>/`.

Все относительные пути к файлам и иконкам (`./`) работают как в корне домена, так и в подпапке репозитория GitHub Pages.

## Функционал
- Вход и регистрация (Email, отображаемое имя, пароль) через Firebase Auth.
- При регистрации обязателен верный инвайт-код (`arch2026` в `config.js`).
- Общий чат «General» для всех участников.
- Личные сообщения (ЛС) с любым зарегистрированным пользователем из списка участников.
- Синхронизация в реальном времени через Firestore `onSnapshot`: имена отправителей, время отправки, статус «в сети» (поле `lastSeen` обновляется при активности).
- Отправка изображений: сжатие в браузере через HTML5 Canvas (до ~800 px по ширине, JPEG качество 0.7) в base64 прямо в документ Firestore — без платного Firebase Storage.
- Звуковое уведомление через Web Audio API (короткий приятный сигнал, без внешних mp3) при получении сообщения, если вкладка не в фокусе или открыт другой чат.
- Адаптивный дизайн в стиле Arch Linux: строгая тёмная тема `#0f1115`, панели `#161920`, фирменный синий акцент `#1793d1`; удобно на ПК и смартфоне (кнопка возврата к списку чатов на мобильных).
- PWA: `manifest.json`, векторная иконка с буквой A (в стиле арки Arch), `service-worker.js` для установки на главный экран телефона.

## Правила безопасности (`firestore.rules`)
Читать и писать могут только авторизованные пользователи. Пользователь правит только свой профиль (`users/{uid}`) и свои сообщения. Участники чата читают сам чат и сообщения в нём.

## Примечания
- Отдельные составные индексы Firestore не требуются: список чатов сортируется на клиенте, а порядок сообщений задаётся одним полем `createdAt` (однопольевой индекс создаётся автоматически).
- Один документ сообщения ограничен 1 МБ; сжатое изображение обычно составляет ≈100–300 КБ и укладывается в это ограничение.
- Для работы звука браузер требует первоначального взаимодействия пользователя (клик по странице), после чего аудиоконтекст разблокируется.
