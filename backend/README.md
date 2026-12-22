# NEURO + DUO API (Cloudflare Worker + D1 + Durable Object)
Один Worker обслуживает и NEURO (рейтинг, друзья, дуэли), и DUO (онлайн-комнаты на двоих).
Durable Object нельзя добавить через быстрый редактор панели, нужен деплой через wrangler:
1. `npm i -g wrangler` (или `npx wrangler`), `wrangler login`.
2. `wrangler d1 create neuro` -> впиши database_id в wrangler.toml -> `wrangler d1 migrations apply neuro --remote`.
3. В wrangler.toml поставь `ALLOWED_ORIGINS` = адреса, где лежат neuro.html и duo.html, через запятую, без слэша в конце.
4. `wrangler secret put BOT_TOKEN` (токен бота из BotFather).
5. `wrangler deploy`. Если wrangler не ставится на телефоне: положи папку backend в GitHub-репозиторий и подключи его в Cloudflare (Workers Builds), он сам выполнит деплой с миграциями.
6. В neuro.html и duo.html впиши `API` (адрес Worker) и `BOT_LINK` (https://t.me/ИМЯ_БОТА/ИМЯ_ПРИЛОЖЕНИЯ).
DEV=1 включает вход без Telegram (`?dev=1:Имя` в адресе). Только для тестов, в продакшене не ставить.
Комнаты DUO: WebSocket /ws/room/<КОД>?a=<initData>, максимум двое, сервер только пересылает сообщения.
Остальные эндпоинты NEURO: POST /api/score, GET /api/lb, GET /api/search, /api/friends/*, /api/duels/*.
