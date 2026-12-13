# RUNBOOK — эксплуатация Psy-Education Hub

Короткие процедуры для дежурного/автора. Все команды — из корня проекта
`C:\Users\VendO\Desktop\ПРОЕКТЫ\psychology-portal`.

---

## 1. Деплой

```powershell
git status
git add <файлы>
git commit -m "fix(ui): ..."
git push origin master
```

1. GitHub Action **Sync gh-pages** зеркалит `master` в `gh-pages`.
2. GitHub Pages пересобирает сайт (30–90 секунд).
3. Проверка:

```powershell
(Invoke-WebRequest https://ansverd0.github.io/psychology-portal/sw.js -UseBasicParsing).Content |
  Select-String "CACHE_NAME"
```

Если `CACHE_NAME` не изменился, а статику меняли — вы забыли поднять версию в `sw.js`.

### Откат

```powershell
git log --oneline -5
git revert <bad-commit>        # безопасный откат
git push origin master
```

Экстренно (только если понимаете последствия):

```powershell
git reset --hard <good-commit>
git push --force origin master
```

После отката также поднимите `CACHE_NAME`, иначе браузеры останутся на сломанной версии.

---

## 2. Кэш и Service Worker

- Список кэшируемых файлов — `ASSETS` в `sw.js`.
- Любое изменение HTML/CSS/JS → `CACHE_NAME = 'psy-hub-vN+1'`.
- Версия **контента** (`version_control`) обновляется автоматически триггерами при INSERT/UPDATE/DELETE в контентных таблицах (`db/2026-10-25_auto_content_version.sql`). Вручную бампать не нужно; после правок в Table Editor клиенты сами скачают новую версию.
- Обновление у пользователя: вкладка получает новый SW, показывается баннер «Доступна новая версия»; перезагрузка — по кнопке, введённый текст не теряется.
- Если пользователь видит старую версию: Ctrl+F5; в DevTools → Application → Service Workers → Unregister.

---

## 3. Бэкапы БД

### Вручную (перед миграцией)

```powershell
node scripts/backup-db.mjs
# результат: backups\<timestamp>_db\*.json + _security_before.json
```

### Автоматически

Workflow `.github/workflows/backup.yml` запускается ежедневно в 03:00 UTC (06:00 МСК) и вручную:

- нужны секреты `SUPABASE_PAT`, `SUPABASE_PROJECT_REF`, `BACKUP_PASSPHRASE`;
- дамп шифруется GPG (AES256) и 14 дней лежит в artifact;
- без `BACKUP_PASSPHRASE` workflow падает и **не** выгружает открытый дамп;
- без `SUPABASE_PAT`/`SUPABASE_PROJECT_REF` шаг тоже падает (`exit 1`), поэтому зелёный запуск всегда означает, что дамп действительно снят (до 10.11.2026 там стоял `exit 0` и «зелёный» мог означать «бэкап пропущен»).
- Проверять не «зелёный», а артефакт: скачать `db-backup-<run_id>`, расшифровать по п. 3.1 и сверить число таблиц/строк.

### Восстановление

1. Скачать artifact `db-backup-<run_id>`.
2. Расшифровать:

```bash
gpg --batch --yes --decrypt --passphrase "$BACKUP_PASSPHRASE" \
  -o backup.tar.gz backup.tar.gz.gpg
tar -xzf backup.tar.gz -C restore/
```

3. В `restore/` — JSON по таблицам. Автоматического восстановления нет: импорт выполняется вручную через Supabase Dashboard/Table Editor или SQL с учётом внешних ключей (`users_profiles` → исследовательские таблицы).
4. После восстановления проверить `node scripts/check-permissions.mjs` и сайт.

> Бэкап — снимок данных, не схема. Схема хранится в `db/*.sql` и в Supabase.

---

## 4. Ротация PAT (Management API)

PAT даёт полный доступ к БД в обход RLS, поэтому хранится только в `.env`.

1. Supabase Dashboard → Account → Access Tokens → **Revoke** старый токен.
2. Создать новый (срок — минимально необходимый).
3. Положить в `.env`:

```
SUPABASE_PAT=sbp_...
```

4. Проверить:

```powershell
node scripts/backup-db.mjs
```

5. Старые копии (`.mcp.json`, `.vscode`, `.kodacli`) не должны содержать токен; MCP запускается через `node scripts/mcp-supabase.mjs`.

При компрометации: отозвать токен → сменить `service_role` (Dashboard → Settings → API → Rotate) → обновить `.env` → проверить сайт.

---

## 5. Проверка RLS/прав

```powershell
node scripts/check-permissions.mjs
```

Ожидаемо 28/28 PASS:

- anon читает `articles`;
- не пишет/не удаляет `glossary`;
- создаёт профиль, читает свой ключ, не меняет профиль;
- не читает `session_essays`, но может отправить эссе;
- **не пишет в `quiz_results` напрямую** (политика `quiz insert` снята `db/2026-11-10_quiz_results_rpc_only.sql`),
  но пишет результат через RPC `log_quiz_result` — и проверка убеждается, что ряд действительно лёг
  в таблицу, а `users_profiles.tests_completed_count` вырос на 1;
- `service_role` читает эссе;
- читает `practice_tasks`, но не пишет в неё и не читает/не пишет `practice_attempts`
  напрямую; choice/open-попытки проходят через RPC, `self_score` и `max_score` считаются
  на сервере.

Скрипт создаёт временные строки и удаляет их через `service_role`. Если проверка падает — не деплоить,
разобраться с грантами/политиками.

---

## 6. Миграции

```powershell
node scripts/db-exec.mjs db/2026-10-25_enable_rls.sql --dry-run
node scripts/db-exec.mjs db/2026-10-25_enable_rls.sql
```

Правила:

- сначала бэкап;
- DDL — в транзакции `begin; ... commit;`;
- `--dry-run` заменяет финальный `COMMIT` на `ROLLBACK`;
- после DDL — `notify pgrst, 'reload schema';` (уже есть в миграции).

---

## 7. Инциденты

### Сайт не открывается

1. `https://ansverd0.github.io/psychology-portal/` — проверить с телефона/другой сети.
2. GitHub → Actions → последний **Sync gh-pages** и **pages build and deployment**.
3. Если Pages недоступен — проверить статус GitHub; Vercel-зеркало из РФ не показатель.
4. Мониторинг `monitor.yml` создаёт issue с меткой `incident` и закрывает его после восстановления.

### Supabase не отвечает

1. Status page Supabase.
2. Проверить REST:

```powershell
curl.exe -H "apikey: <publishable>" -H "Authorization: Bearer <publishable>" `
  "https://lrjszannmammzzqotaro.supabase.co/rest/v1/version_control?select=version&limit=1"
```

3. Сайт уйдёт в офлайн-снимок из `localStorage`; данные не теряются, но новые не пишутся.
4. Если проект на паузе (free plan) — разбудить в Dashboard.

### Опрос не открывается у участника

1. Самый частый случай (подтверждён 01.11.2026): приватный DNS или блокировщик режет `supabase.co` — страница ~6 с висит на «Загрузке…», затем показывает «Сервер исследования не отвечает».
2. Попросить отключить приватный DNS (Android: Настройки → Сеть и интернет → Частный DNS → Выкл; AdGuard, NextDNS и подобные) или блокировщик рекламы, либо включить VPN/другую сеть.
3. Проверить, что участник видит новые вопросы: страница запрашивает `rpc/survey_state` сразу после загрузки.
4. Лог участника: на `survey.html` кнопка «Диагностика» → «Скачать .txt» (там же окружение, сеть и ошибки).
5. Если блокировки массовые — завести собственный домен для API (custom domain в Supabase или прокси), код при этом не меняется.

### Аналитика/согласие

- Метрика не грузится до нажатия «Разрешить аналитику».
- Проверить: DevTools → Application → Local Storage → `analytics_consent` (`granted`/`denied`).
- Отозвать: `privacy.html` → кнопка «Отозвать согласие» (удаляет отметку) или очистить localStorage.
- Вебвизор не должен записывать ввод: у полей класс `ym-disable-keys`.

### Секрет попал в git

1. Немедленно отозвать токен/ключ.
2. Удалить из истории (`git filter-repo`) или считать репозиторий скомпрометированным.
3. Проверить GitHub Secret Scanning.

---

## 8. Мониторинг

`monitor.yml` каждые 30 минут проверяет:

- `index.html`;
- `sw.js`;
- `version_control` через Supabase REST;
- **свежесть бэкапа**: последний успешный запуск `backup.yml` должен быть не старше 26 часов (запрос к Actions API, право `actions: read`).

При сбое создаёт issue с меткой `incident`, при восстановлении — закрывает. GitHub отключит scheduled workflow после 60 дней без активности в репозитории — периодически делайте любой коммит.

---

## 9. Секреты GitHub Actions

| Секрет | Где взять | Обязателен |
|---|---|---|
| `SUPABASE_PAT` | Supabase → Account → Access Tokens | для backup |
| `SUPABASE_PROJECT_REF` | `lrjszannmammzzqotaro` | для backup |
| `BACKUP_PASSPHRASE` | сгенерировать, хранить вне git | для backup |

`GITHUB_TOKEN` выдаётся автоматически, используется мониторингом для issue.

---

## 10. Политика данных

- Страница: `privacy.html`.
- Согласие в модалке: чекбокс **не** предзаполнен, ссылка на политику.
- Аналитика: `js/analytics.js`, только после согласия.
- При изменении состава данных/третьих лиц обновить `privacy.html` и дату редакции.

---

## 11. Диагностика фронтенда (CSP и Web Vitals)

### CSP

- Политика задана `<meta http-equiv="Content-Security-Policy">` в `<head>` каждой страницы; менять её нужно синхронно во всех 11 контентных страницах (`404.html` автономна и CSP не использует).
- Нарушения видны в DevTools → Console как `Refused to load…`; проверять после добавления любого внешнего домена.
- GitHub Pages не отдаёт HTTP-заголовки, поэтому `X-Content-Type-Options`/HSTS/`frame-ancestors` недоступны — не пытаться «починить» это в HTML.
- `'unsafe-inline'` в `script-src` сохраняется: inline-обработчики (`tests.html`) и inline `<script>` в `privacy.html`; плитки в `U-01` уже переведены на ссылки.

### Web Vitals

- Модуль `js/vitals.js`; результат — в `localStorage['hub_web_vitals']` (20 последних загрузок).
- В консоли страницы: `hubVitals.latest()` — последняя запись, `hubVitals.log()` — все, `hubVitals.clear()` — очистить.
- После согласия на аналитику метрики уходят в Метрику: параметры + цель `web_vitals`.
- Ориентиры: LCP < 2.5 с, CLS < 0.1, INP < 200 мс.

---

## 12. Vendor-библиотеки

```powershell
node scripts/check-vendor.mjs            # сверка с js/vendor/manifest.json
node scripts/check-vendor.mjs --update   # после осознанной замены файла
```

После замены библиотеки поднимите `CACHE_NAME` в `sw.js` и проверьте `tickets.html`/`sections.html` (DOMPurify) и загрузку данных (supabase-js).

---

## 13. SEO, 404 и печать

- `robots.txt` и `sitemap.xml` — 200; sitemap содержит 9 URL (без `offline.html` и `survey.html`).
- `404.html` — автономная страница; открыть несуществующий путь (`/psychology-portal/no-such-page`) — статус 404 и текст «Страница не найдена».
- `canonical`, `og:url`, `og:image` — абсолютные URL `https://ansverd0.github.io/psychology-portal/…`; при переезде на домен обновить их, `sitemap.xml`, `robots.txt` и ссылку в `404.html`.
- Печать билета: `tickets.html` → выбрать вопрос → Ctrl+P; шапка, меню, закладки и подвал не печатаются.
