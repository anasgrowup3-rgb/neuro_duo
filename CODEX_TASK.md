# Задача: развернуть NEURO и DUO

Структура:
- web/neuro.html и web/duo.html: две статические страницы (Telegram Mini App). Это одиночные файлы, сборка не нужна.
- backend/: Cloudflare Worker (worker.js) с D1 (рейтинг, друзья, дуэли NEURO) и Durable Object `Room` (онлайн-комнаты на двоих для DUO).

Что сделать:
1. Создать репозиторий с этой структурой и закоммитить.
2. Бэкенд (папка backend): `wrangler d1 create neuro`, вписать database_id в wrangler.toml, применить миграции (`wrangler d1 migrations apply neuro --remote`), `wrangler deploy`. Durable Object `Room` и миграция уже описаны в wrangler.toml.
3. Секрет бота: `wrangler secret put BOT_TOKEN`. Токен спросить у владельца, в файлы и в репозиторий его не записывать.
4. Фронтенд: выложить папку web на Cloudflare Pages (или другой HTTPS-хостинг).
5. В wrangler.toml в `ALLOWED_ORIGINS` вписать адрес, где лежит web (только origin, без слэша в конце), и передеплоить Worker.
6. В начале скрипта в web/neuro.html и web/duo.html заполнить константы `API` (адрес Worker, https://...) и `BOT_LINK` (https://t.me/ИМЯ_БОТА/ИМЯ_ПРИЛОЖЕНИЯ).
7. В BotFather создать Mini App (или Menu Button) с адресом страницы. Переменную DEV в продакшене не включать.
8. Проверить: открыть DUO в Telegram с двух аккаунтов, создать комнату, зайти по ссылке, сыграть в каждую из четырёх игр. Проверить в NEURO поиск друга, дуэль и рейтинг.

Ничего не выдумывать: адреса, токены и ID брать у владельца. Если что-то не получилось развернуть, сказать, что именно, а не отмечать как готовое.
