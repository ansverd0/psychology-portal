# Psy-Education Hub

Учебный портал для студентов-психологов: конспекты билетов, тренажёр терминов, тесты,
статьи, литература, практикум и опрос ШАМ + ССПМ. Отдельно на портале идёт сбор
данных исследования — цифровой след учебной деятельности.

- **Рабочий сайт:** https://ansverd0.github.io/psychology-portal/
- **Репозиторий:** https://github.com/ansverd0/psychology-portal
- **Supabase:** проект `lrjszannmammzzqotaro` (PostgreSQL + REST + RPC)
- **Текущее состояние:** [состояние.md](состояние.md); правила и бэклог —
  [TECH-ROADMAP.md](TECH-ROADMAP.md); устройство — [TECHCARD.md](TECHCARD.md);
  эксплуатация — [docs/RUNBOOK.md](docs/RUNBOOK.md).

> Vercel-зеркало `psy-education.vercel.app` из России не открывается (обрыв TLS).
> Для проверок — GitHub Pages или локальный сервер.

## Что внутри

| Сущность | Сколько |
|---|---:|
| Дисциплины | 33 |
| Билеты | 380 |
| Статьи | 196 |
| Карточки | 1 192 |
| Тесты | 632 |
| Задания практикума | 4 |
| Новости | 11 |

Материалы есть у 26 дисциплин (карточки и тесты), билеты — у 15.
Двенадцать дисциплин сессии 2026/2027 закрыты полностью.

## Стек

- Чистый HTML5/CSS3/JS без сборщика.
- Supabase (Auth не используется; ключ студента — анонимный текстовый ID).
- PWA: Service Worker `psy-hub-v45`, офлайн-кэш.
- Яндекс.Метрика — только после согласия на аналитику.
- Деплой: push в `master` → GitHub Actions → ветка `gh-pages` → GitHub Pages.

## Структура

```
index.html, tickets.html, sections.html, cards.html, tests.html, library.html,
news.html, privacy.html, survey.html, practice.html, offline.html
404.html, robots.txt, sitemap.xml, style.css, sw.js
assets/             favicon.svg, og-image.png (1200×630)
js/                 модули страниц, tracker.js, vendor/, manifest.json
db/                 19 SQL-миграций
materials/          disciplines.json + <дисциплина>/content/*.json
scripts/            импорт, проверки, метрики, выгрузка, бэкап
scripts/audit/      UI-пробы и человеческие проходы
docs/               RUNBOOK, METHOD-FREEZE, TECHSPEC, SPEC-PRACTICE, VKR
защита-ВКР-18-12/   комплект защиты программы ВКР (18.12.2026)
backups/            локальные дампы БД
Книги/              книги-источники для ВКР
```

## Локальный запуск

```powershell
cd "$env:USERPROFILE\Desktop\ПРОЕКТЫ\psychology-portal"
python -m http.server 8767 --bind 127.0.0.1
```

Открыть http://127.0.0.1:8767/index.html. Секреты не нужны: сайт читает Supabase
по публичному publishable-ключу.

## Переменные окружения

Скопируйте `.env.example` в `.env` и заполните. `.env` в git не попадает.

| Переменная | Назначение |
|---|---|
| `SUPABASE_URL` | URL проекта |
| `SUPABASE_ANON_KEY` | публичный ключ (можно не задавать локально) |
| `SUPABASE_SERVICE_ROLE` | только для серверных скриптов, **никогда** в браузер |
| `SUPABASE_PAT` | Management API: бэкапы и миграции |
| `SUPABASE_PROJECT_REF` | ref проекта |

Секреты для GitHub Actions: `SUPABASE_PAT`, `SUPABASE_PROJECT_REF`, `BACKUP_PASSPHRASE`.
На 14.12.2026 `SUPABASE_PAT` в GitHub Secrets не обновлён — бэкап в Actions красный.

## Скрипты

```powershell
node scripts/backup-db.mjs                  # дамп public-таблиц + снимок RLS/грантов
node scripts/db-exec.mjs db/file.sql --dry-run
node scripts/db-exec.mjs db/file.sql        # применить миграцию
node scripts/content-import.mjs             # импорт materials (идемпотентный)
node scripts/build-disciplines.mjs          # js/disciplines.js из materials/disciplines.json
node scripts/check-permissions.mjs          # 28 проверок прав anon
node scripts/check-research.mjs             # RPC исследования и практикума
node scripts/check-vendor.mjs               # sha256 vendor-библиотек
node scripts/practice-report.mjs            # отчёт «Практикума»
node scripts/metrics.mjs --selftest         # формулы цифрового следа, 25/25
node scripts/export-research.mjs --from 2026-12-01
node scripts/survey-report.mjs              # разбор опроса и отбраковка
node scripts/mcp-supabase.mjs               # MCP-сервер с токеном из .env
npm run check:ui                            # UI-регрессия в headless Chrome
```

## Тесты

`npm run check:ui` — headless Chrome через CDP, без зависимостей: раскладка 390–1920,
закладки, поиск, мобильная навигация, офлайн/ретрай, подвал, журнал опроса, практикум,
аудит 12 страниц × 3 ширины. На 14.12.2026 — **179/179**, 0 упавших. Нужен Chrome/Edge
и доступ к Supabase. `node scripts/ui-probe.mjs --only=layout` — один сценарий,
`--only=visual` — только скриншоты в `.audit/shots`, `--base=https://...` — проверка
задеплоенной сборки.

Ручная проверка, если трогали вёрстку:

- 1440 / 1024 / 768 / 390 px — нет горизонтального скролла;
- билеты, статьи, карточки, тесты, новости и литература отдают контент;
- вики-термины показывают подсказки, закладки сохраняются после перезагрузки;
- клавиатура: Tab/Enter по плиткам, Esc и focus trap в модалке;
- 404: несуществующий путь отдаёт `404.html`; печать: Ctrl+P на `tickets.html`;
- `node scripts/check-permissions.mjs` — 28/28 PASS; `node scripts/check-vendor.mjs` — sha256 совпадает;
- в консоли нет ошибок CSP; `hubVitals.latest()` в DevTools показывает LCP/CLS/INP.

## Деплой

```powershell
git add <файлы>
git commit -m "тип(область): что сделано"
git push origin master
```

GitHub Action `Sync gh-pages` зеркалит `master` в `gh-pages`, Pages пересобирается.
Через 30–90 секунд проверьте `https://ansverd0.github.io/psychology-portal/sw.js` —
версия `CACHE_NAME` должна измениться.

> При любом изменении файлов из списка `ASSETS` в `sw.js` поднимайте `CACHE_NAME`,
> иначе пользователи останутся на старом кэше.

## Безопасность

- RLS включён во всех 21 таблице `public`; `anon` читает контент и задания, создаёт
  профиль и пишет ответы методик; попытки практикума и результаты тестов — только через RPC.
- Контент из БД санитизируется (DOMPurify + экранирование).
- Секреты — только в `.env`; `.mcp.json` и `.env` в `.gitignore`.
- Политика данных и согласие: `privacy.html`; поля ввода закрыты от Вебвизора.
- CSP через `<meta http-equiv>` и `Referrer-Policy` на всех страницах
  (GitHub Pages не даёт HTTP-заголовки).
- Версии и sha256 vendor-библиотек — `js/vendor/manifest.json`.

## Документация

| Документ | О чём |
|---|---|
| [состояние.md](состояние.md) | текущее состояние и дорожная карта |
| [TECH-ROADMAP.md](TECH-ROADMAP.md) | правила, бэклог, этапы, журнал |
| [TECHCARD.md](TECHCARD.md) | техническая карта: файлы, БД, механизмы |
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | эксплуатация, бэкапы, инциденты |
| [docs/METHOD-FREEZE.md](docs/METHOD-FREEZE.md) | замороженная методика и метрики |
| [docs/TECHSPEC-FOOTPRINT.md](docs/TECHSPEC-FOOTPRINT.md) | цифровой след: формулы |
| [docs/PLAN-RESEARCH.md](docs/PLAN-RESEARCH.md) | план исследования и сбора |
| [docs/SPEC-PRACTICE.md](docs/SPEC-PRACTICE.md) | практикум: модель, контент, приёмка |
| [docs/CONTENT-STYLE.md](docs/CONTENT-STYLE.md) | правила написания контента |
| [docs/CONTENT-AUDIT-2026-12-01.md](docs/CONTENT-AUDIT-2026-12-01.md) | аудит контента и остатки |
| [docs/VKR-2026-11-20.md](docs/VKR-2026-11-20.md) | карта ВКР |
| [docs/VKR-REQUIREMENTS-2026-11-20.md](docs/VKR-REQUIREMENTS-2026-11-20.md) | требования ПетрГУ/ИПП |
