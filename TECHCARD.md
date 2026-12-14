# TECHCARD — техническая карта Psy-Education Hub

> Одна актуальная техкарта. Бэклог, правила и история — в [TECH-ROADMAP.md](TECH-ROADMAP.md);
> текущее состояние и дорожная карта — в [состояние.md](состояние.md).
> Обновлено: 14.12.2026, Service Worker `psy-hub-v45`.

**Сайт:** https://ansverd0.github.io/psychology-portal/ · **Репозиторий:**
https://github.com/ansverd0/psychology-portal · **Supabase:** `lrjszannmammzzqotaro`.

---

## СТЕК

- **Frontend:** чистый HTML5/CSS3/JS, без сборщика и фреймворков.
- **Backend:** Supabase (PostgreSQL + REST + RPC), RLS включён во всех 21 таблице `public`.
- **PWA:** Service Worker `sw.js`, cache-first статика, офлайн-страница.
- **Аналитика:** Яндекс.Метрика `112398882` — только после согласия; Вебвизор не пишет поля.
- **Деплой:** push в `master` → GitHub Actions `pages.yml` → ветка `gh-pages` → GitHub Pages.

---

## СТРУКТУРА

```
index.html, tickets.html, sections.html, cards.html, tests.html, library.html,
news.html, privacy.html, survey.html, practice.html, offline.html
404.html, robots.txt, sitemap.xml, style.css, sw.js
assets/                 favicon.svg, og-image.png (1200×630)
db/                     19 SQL-миграций (RLS, исследование, практикум, след)
materials/              disciplines.json + <дисциплина>/content/*.json
scripts/                backup, db-exec, content-import, build-disciplines,
                        check-permissions, check-research, check-vendor,
                        metrics, export-research, survey-report, practice-report,
                        ui-probe, mcp-supabase
scripts/audit/          UI-аудит и человеческие проходы (пишут в .audit/)
docs/                   RUNBOOK, METHOD-FREEZE, TECHSPEC-FOOTPRINT,
                        PLAN-RESEARCH, SPEC-PRACTICE, CONTENT-STYLE,
                        CONTENT-AUDIT, VKR-*, KR-Rumyantseva
js/
  supabase-config.js    клиент, PAGE_LOADERS, кэш страниц, SW-регистрация
  analytics.js          Метрика после согласия, защита полей
  vitals.js             Web Vitals → localStorage и Метрика
  ui-notify.js          тосты и уведомления
  auth.js               анонимный ключ, вход, согласие
  tickets.js            билеты
  sections-wiki.js      статьи, сегменты чтения, вики-подсветка
  flashcards.js         карточки
  quiz.js               тесты, RPC log_quiz_result
  news-library.js       новости и библиотека
  bookmarks.js          закладки (localStorage)
  disciplines.js        реестр 33 дисциплин (генерируется из materials/disciplines.json)
  live-search.js        живой поиск
  tracker.js            журнал событий (event_id, батчи, sendBeacon)
  survey-data.js        пункты ШАМ и ССПМ
  survey.js             страница опроса
  essay.js              эссе: окно, 4 вопроса, валидация, RPC submit_essay
  essay-entry.js        ссылка на эссе на главной (если окно открыто)
  practice.js           практикум: список, фильтры, оба потока, прогресс
  client-log.js         журнал ошибок и диагностика опроса
  vendor/               supabase-js 2.43.4, DOMPurify 3.0.11, manifest.json (sha256)
```

---

## БАЗА ДАННЫХ

21 таблица в `public`, у всех RLS. Основные:

| Таблица | Назначение | Ключевые поля |
|---|---|---|
| `users_profiles` | анонимные ключи | `user_key` (unique), `course`, `group_code`, `survey_done`, `essay_done`, `tests_completed_count`, `is_test` |
| `disciplines` | 33 дисциплины | `id`, `title`, `short_title`, `emoji` |
| `tickets` | 380 билетов | `number`, `title`, `recommend_time`, `plan`, `content`, `discipline_id`, `ai_generated` |
| `articles` | 196 статей | `title`, `content`, `discipline_id`, `source`, `ai_generated` |
| `flashcards` | 1 192 карточки | `term`, `definition`, `discipline_id` |
| `tests` | 632 теста | `question`, `options`, `correct_index`, `link_url`, `discipline_id` |
| `glossary` | 365 терминов | `term`, `definition` |
| `library` / `ticket_library` | 20 книг и 377 связей | `title`, `author`, `annotation`; `ticket_id`, `book_id` |
| `news` | 11 записей | `date`, `title`, `changes` |
| `version_control` | автоверсия контента | `version` (триггеры на контентных таблицах) |
| `instrument_keys` | ключи методик | `instrument`, `scale`, `item_no`, `sign` |
| `instrument_responses` | ответы ШАМ и ССПМ | `user_key`, `instrument`, `answers`, `scales`, `duration_ms` |
| `events` | цифровой след | `user_key`, `session_id`, `page`, `event`, `ts`, `dwell_ms`, `scroll_pct`, `event_id`, `meta` |
| `study_groups` / `deadlines` | группы и даты сессии | `course`, `group_code`, `discipline_id`, `kind`, `due_at` |
| `practice_tasks` | 56 заданий практикума | `slug`, `level`, `kind`, `criteria`, `options`, `model_answer`, `active` |
| `practice_attempts` | попытки (только RPC) | `user_key`, `task_id`, `answer`, `self_score`, `max_score`, `is_correct` |
| `quiz_results` | результаты тестов (только RPC) | `user_key`, `discipline_id`, `score_obtained`, `total_questions`, `percentage` |
| `session_essays` | эссе (`essay.html`, `js/essay.js`, RPC `submit_essay`; одно на ключ) | `user_key`, `motive_text`, `emotion_text`, `evaluation_text`, `regulation_text`, `word_count` |

Дисциплин — 33; материалы есть у 26 (карточки и тесты), билеты — у 15.

---

## ЗАГРУЗКА ДАННЫХ

- `PAGE_LOADERS` в `js/supabase-config.js`: каждая страница грузит только свои таблицы.
  `index` — без Supabase; `cards` — `flashcards`; `tests` — `tests`;
  `practice` — `practice_tasks`; `tickets` — `tickets` + `ticket_library` + `library`;
  `sections` — `articles` + `glossary`; `library` — `library`; `news` — `news`.
- Кэш страницы: `hub_page_cache_<page>`, `hub_page_version_<page>`; снимок рисуется
  сразу, версия проверяется в фоне.
- `version_control` обновляется триггерами; вручную не бампается.
- Массовый импорт: `node scripts/content-import.mjs` — идемпотентный upsert
  (типы `tickets`, `articles`, `flashcards`, `tests`, `practice`).
- Реестр дисциплин: `node scripts/build-disciplines.mjs` генерирует `js/disciplines.js`
  из `materials/disciplines.json`.

---

## АВТОРИЗАЦИЯ

- Ключ «цвет-объект-число» (например, `зеленый-кедр-77`), `localStorage` + INSERT
  в `users_profiles`; старый ключ вводится на другом устройстве и восстанавливается.
- Перед созданием ключа — согласие на исследование (`js/auth.js`).
- Гость читает и решает, но попытки и прогресс остаются только на устройстве.
- Метрика получает `UserID` только после согласия на аналитику.

---

## ЦИФРОВОЙ СЛЕД

- `js/tracker.js` шлёт батчи в RPC `log_events`; у события есть `event_id` (uuid),
  повторный батч возвращает 0, старый клиент без `event_id` принимается с дедупом
  по отпечатку.
- События: `page_view`, `page_leave`, `ticket_open`, `article_open`, `article_leave`
  (`article_id`, `dwell_ms`, `scroll_pct`), `test_start`, `test_complete`, `card_flip`,
  `search`, `bookmark`, `task_open`, `task_submit`, `self_check`, вехи опроса.
- Скрытая вкладка вычитается из времени статьи; ночные сессии режутся по МСК.
- Метрики считает `scripts/metrics.mjs` (25 самопроверок), выгрузку —
  `scripts/export-research.mjs` (`users.csv`, `events.csv`, `essays.csv`,
  `practice.csv`, `funnel.csv`, словарь).

---

## ПРАКТИКУМ

- `practice.html` + `js/practice.js`: сайдбар с прогрессом, фильтры дисциплин и уровней,
  список задач, карточка задания.
- Потоки: `choice` — выбор → «Проверить» → RPC `submit_practice_attempt`;
  `open` — ответ → критерии 0/1/2 → «Сохранить попытку» → эталон.
- Гость проверяет себя без записи; ключ сохраняет попытку в БД.
- `?task=<id>` + `pushState`/`popstate`; F5 сохраняет задание и прокрутку.
- Сейчас 4 задания (`general-psych`), 2 проверочные попытки.

---

## SERVICE WORKER

- `CACHE_NAME = 'psy-hub-v45'`. При любом изменении файлов из `ASSETS` — поднять версию.
- cache-first для статики, network-first для навигации с таймаутом 2.5 с,
  фолбек — `offline.html`; ошибка `cache.add()` не валит установку.
- Обновление: `skipWaiting` + баннер «Доступна новая версия» без принудительного reload.
- Supabase-запросы не кэшируются.

---

## WEB VITALS

- `js/vitals.js` на всех страницах: LCP, CLS, INP, FCP, TTFB.
- Отчёт один раз на `pagehide`/`visibilitychange`; `localStorage['hub_web_vitals']` —
  последние 20 загрузок; в Метрику — только после согласия.
- В консоли: `hubVitals.latest()`, `hubVitals.log()`, `hubVitals.clear()`.

---

## SEO И ДОСТУПНОСТЬ

- `meta description` — на 11 страницах; `canonical` + OG/Twitter — на 10
  (кроме `404.html` и `survey.html`); favicon и `og-image` в `assets/`.
- `robots.txt`, `sitemap.xml` (9 URL), автономная `404.html`.
- Плитки меню — ссылки `<a href>` с `:focus-visible`; модалка — `role="dialog"`,
  `aria-modal`, Esc, focus trap, возврат фокуса.
- Печать билета: Ctrl+P на `tickets.html` — без шапки, меню и подвала.

---

## БЕЗОПАСНОСТЬ: CSP

- На 11 контентных страницах `<meta http-equiv="Content-Security-Policy">` и
  `Referrer-Policy`; `404.html` автономна.
- `default-src 'self'`; скрипты — `'self' 'unsafe-inline'` + `https://mc.yandex.ru`;
  стили — `'self' 'unsafe-inline'`; `connect-src` — Supabase и Метрика.
- GitHub Pages не отдаёт HTTP-заголовки, поэтому HSTS, `frame-ancestors` и
  `X-Content-Type-Options` недоступны — только meta-CSP.

---

## VENDOR

- `js/vendor/supabase.js` — supabase-js 2.43.4; `js/vendor/dompurify.min.js` — DOMPurify 3.0.11.
- Версии, размеры и sha256 — `js/vendor/manifest.json`; проверка —
  `node scripts/check-vendor.mjs` (код 1 при расхождении).
- После замены файла: `node scripts/check-vendor.mjs --update`, затем поднять `CACHE_NAME`.

---

## ПРОВЕРКИ

| Команда | Что проверяет | 14.12.2026 |
|---|---|---|
| `npm run check:ui` | headless Chrome: раскладка, закладки, поиск, опрос, эссе, офлайн, практикум, аудит страниц | **195/195**, 0 упавших |
| `npm run test:metrics` | формулы `metrics.mjs` | **25/25** |
| `node scripts/check-research.mjs` | RPC исследования, эссе и практикума | все PASS (57) |
| `node scripts/check-permissions.mjs` | права `anon` | **28/28** |
| `node scripts/check-vendor.mjs` | sha256 vendor | совпадает |
| `node scripts/practice-report.mjs` | задания и попытки | 56 задач, 2 попытки |

Ручная проверка: 1440/1024/768/390 px без горизонтального скролла; Tab/Enter по плиткам;
Esc и focus trap в модалке; 404 на несуществующий путь; Ctrl+P на `tickets.html`;
в консоли нет ошибок CSP.

---

## ИЗВЕСТНЫЕ ПРОБЛЕМЫ И ДОЛГ

- HTTP-заголовки безопасности на GitHub Pages недоступны — только meta-CSP.
- Нет unit/E2E в CI; `check:ui` запускается локально (`A-03`–`A-05`).
- Нет админки, контент правится через Table Editor (`O-01`).
- Из этапа 3 остались `U-10` (копирование ключа/QR) и `A-07` (закладки по id).
- Из этапа 2 остались `R-08` (офлайн-очередь), `R-10` (админка
  исследователя), `R-12` (отзыв согласия).
- `SUPABASE_PAT` в GitHub Secrets не обновлён — бэкап в Actions красный с 17.11.
- Практикум закрыт (56 заданий по 15 дисциплинам); эссе-интерфейс собран 14.12, окно ещё не открыто.

---

## ИНТЕРФЕЙС

Текущий вид — живая сборка `db70636` плюс блоки спринта «Практикум»: `:root`-токены,
`.page-head`, `.auth-modal`, `.skip-link`, раздел практикума. Спринты «Экран» и
«Дисциплина» откатаны 21.11.2026, реестр дисциплин на пяти учебных страницах
не внедрён. Новые UI-задачи `UI2-14`…`UI2-29` не планируются.

- Главная: 8 плиток `.menu-item`, шапка «Психология образования»; без ключа запросов к Supabase 0, с ключом — `essay_state` для ссылки на эссе.
- Мобильные: одна колонка, лимиты списков, плавающие кнопки.
- Клавиатура и контраст — по пакету `U-01`–`U-09`.

---

## КОМАНДЫ

```powershell
# локальный сервер
python -m http.server 8767 --bind 127.0.0.1

# проверки
node scripts/check-permissions.mjs
node scripts/check-research.mjs
node scripts/check-vendor.mjs
node scripts/ui-probe.mjs
node scripts/metrics.mjs --selftest

# бэкап и миграции
node scripts/backup-db.mjs
node scripts/db-exec.mjs db/file.sql --dry-run
node scripts/db-exec.mjs db/file.sql

# деплой
git push origin master
```

---

## ССЫЛКИ

- [TECH-ROADMAP.md](TECH-ROADMAP.md) — бэклог, правила, журнал.
- [состояние.md](состояние.md) — текущее состояние и дорожная карта.
- [README.md](README.md) — вход в проект.
- [docs/RUNBOOK.md](docs/RUNBOOK.md) — эксплуатация и восстановление.
- [docs/METHOD-FREEZE.md](docs/METHOD-FREEZE.md) — замороженная методика.
- [docs/TECHSPEC-FOOTPRINT.md](docs/TECHSPEC-FOOTPRINT.md) — цифровой след.
- [docs/SPEC-PRACTICE.md](docs/SPEC-PRACTICE.md) — практикум.
- [docs/CONTENT-STYLE.md](docs/CONTENT-STYLE.md) — правила контента.
- [docs/VKR-2026-11-20.md](docs/VKR-2026-11-20.md) — карта ВКР.
