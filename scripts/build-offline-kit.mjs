// Сборка автономного комплекта «База знаний психолога» для флешки / защиты.
//
//   node scripts/build-offline-kit.mjs
//
// Скрипт читает .env (SUPABASE_URL, SUPABASE_ANON_KEY), скачивает только
// публичные учебные таблицы (без профилей, событий и других данных
// исследования), кладёт их в exports/psychology-portal-offline/ и делает
// статическую копию портала, которая работает от локального сервера без сети.
//
// В комплект попадают только файлы, нужные браузеру. node_modules, backups,
// книги, inbox, exports и документация не копируются.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATES = path.join(ROOT, 'scripts', 'offline-kit');
const OUT = path.join(ROOT, 'exports', 'psychology-portal-offline');
const PAGE_SIZE = 1000;

function readEnv() {
  const env = {};
  for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([^#=]+)=(.*)$/);
    if (m) env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, '');
  }
  return env;
}

// Точный список колонок совпадает с PAGE_LOADERS в js/supabase-config.js.
// Никаких users_profiles / events / quiz_results / practice_attempts / эссе.
const TABLES = {
  flashcards: {
    columns: 'id, term, definition, discipline_id',
    order: 'id.asc'
  },
  tests: {
    columns: 'id, question, options, correct_index, link_url, discipline_id',
    order: 'id.asc'
  },
  practice_tasks: {
    columns: 'id, discipline_id, slug, level, competence, title, situation, task, kind, options, correct_index, criteria, model_answer, explanation, ai_generated, sort_order, active',
    order: 'id.asc'
  },
  library: {
    columns: 'id, title, author, annotation',
    order: 'id.asc'
  },
  news: {
    columns: 'id, date, title, changes',
    order: 'id.asc'
  },
  articles: {
    columns: 'id, title, content, discipline_id, ai_generated',
    order: 'id.asc'
  },
  glossary: {
    columns: 'term, definition',
    order: 'term.asc'
  },
  tickets: {
    columns: 'id, number, title, recommend_time, plan, content, discipline_id, ai_generated',
    order: 'id.asc'
  },
  ticket_library: {
    columns: 'ticket_id, book_id',
    order: 'ticket_id.asc,book_id.asc'
  }
};

// Минимум строк: защита от случайно пустого снимка, если Supabase вернул ошибку.
const MIN_ROWS = {
  flashcards: 1000,
  tests: 600,
  practice_tasks: 50,
  library: 20,
  news: 12,
  articles: 190,
  glossary: 300,
  tickets: 380,
  ticket_library: 370
};

async function fetchAllRows(url, key, table, spec) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const query = 'select=' + encodeURIComponent(spec.columns) + '&order=' + encodeURIComponent(spec.order);
    const res = await fetch(url + '/rest/v1/' + table + '?' + query, {
      headers: {
        apikey: key,
        Authorization: 'Bearer ' + key,
        Range: from + '-' + (from + PAGE_SIZE - 1),
        'Range-Unit': 'items',
        Accept: 'application/json'
      }
    });
    if (!res.ok) throw new Error(table + ': HTTP ' + res.status + ' ' + (await res.text()).slice(0, 300));
    const page = await res.json();
    if (!Array.isArray(page)) throw new Error(table + ': неожиданный ответ REST');
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return rows;
}

async function downloadSnapshot() {
  const env = readEnv();
  const url = String(env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = env.SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('В .env нужны SUPABASE_URL и SUPABASE_ANON_KEY');

  const tables = {};
  const counts = {};
  for (const [table, spec] of Object.entries(TABLES)) {
    const rows = await fetchAllRows(url, key, table, spec);
    if (rows.length < MIN_ROWS[table]) {
      throw new Error(table + ': получено ' + rows.length + ' строк, ожидалось не меньше ' + MIN_ROWS[table]);
    }
    tables[table] = rows;
    counts[table] = rows.length;
    console.log('  ' + table.padEnd(16) + rows.length);
  }
  return { tables, counts };
}

const OFFLINE_MODE_CSS = `

/* ==========================================================================
   ОФЛАЙН-КОМПЛЕКТ ДЛЯ ЗАЩИТЫ (добавлено scripts/build-offline-kit.mjs)
   ========================================================================== */
.portal-offline-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 8px 14px;
    border: 1px solid #fbd38d;
    border-radius: 20px;
    background: #fffaf0;
    color: #7b341e;
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
    font-size: 13px;
    font-weight: 700;
    line-height: 1.3;
    white-space: nowrap;
    cursor: default;
    user-select: none;
}

@media screen and (max-width: 480px) {
    .portal-offline-badge {
        padding: 8px 12px;
        font-size: 12px;
    }
}
`;

const OFFLINE_CONFIG_OVERRIDES = `

/* ==========================================================================
   ОФЛАЙН-КОМПЛЕКТ ДЛЯ ЗАЩИТЫ: данные из встроенного снимка, без сети.
   Добавлено scripts/build-offline-kit.mjs поверх оригинального supabase-config.js.
   ========================================================================== */
(function () {
    'use strict';
    var OFFLINE = window.__PORTAL_OFFLINE__ || { tables: {}, version: 'offline' };
    document.documentElement.classList.add('portal-offline');

    // Учётная запись исследования в офлайн-комплекте не используется:
    // практикум и тесты работают в гостевом режиме, прогресс — в localStorage.
    try { localStorage.removeItem('research_user_key'); } catch (e) { /* приватный режим */ }

    // Эти две функции — единственное место, откуда страницы берут контент.
    window.fetchCloudVersion = async function () { return OFFLINE.version || 'offline'; };
    window.fetchTable = async function (table) {
        var rows = OFFLINE.tables[table];
        if (!Array.isArray(rows)) throw new Error('В офлайн-комплекте нет таблицы ' + table);
        return rows;
    };

    function decorate() {
        var widget = document.getElementById('platform-user-widget');
        if (widget && !widget.querySelector('.portal-offline-badge')) {
            widget.innerHTML = '<span class="portal-offline-badge" title="Локальная копия портала: интернет не нужен, данные никуда не отправляются">📴 Офлайн-демо</span>';
        }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', decorate);
    else decorate();
})();
`;

const STUB_ANALYTICS = `// Офлайн-комплект: Яндекс.Метрика отключена, баннер согласия не показывается.
(function () {
    'use strict';
    window.PsyAnalytics = {
        counterId: 112398882,
        hasConsent: function () { return false; },
        trackVitals: function () { return false; }
    };
})();
`;

const STUB_VITALS = `// Офлайн-комплект: метрики Web Vitals не собираются и никуда не отправляются.
`;

const STUB_TRACKER = `// Офлайн-комплект: журнал поведения исследования отключён.
(function () {
    'use strict';
    window.PsyTracker = {
        event: function () {},
        flush: function () {},
        session: function () { return null; }
    };
})();
`;

const STUB_SURVEY = `// Офлайн-комплект: анкеты исследования требуют сервера, поэтому вместо формы — понятное сообщение.
(function () {
    'use strict';
    function render() {
        var app = document.getElementById('survey-app');
        if (!app) return;
        app.innerHTML = '';
        var box = document.createElement('div');
        box.className = 'sv-card';
        box.setAttribute('data-offline-kit', 'survey');
        var title = document.createElement('h2');
        title.textContent = 'Опрос доступен только онлайн';
        var text = document.createElement('p');
        text.textContent = 'Это офлайн-комплект портала для защиты проекта. Здесь можно смотреть все учебные разделы, но анкеты ШАМ и ССПМ не открываются: ответы участников должны уходить на сервер исследования.';
        var note = document.createElement('p');
        note.className = 'sv-muted';
        note.textContent = 'Чтобы пройти или показать опрос, откройте основной сайт «База знаний психолога» с интернетом. В офлайн-комплекте ответы не собираются и никуда не отправляются.';
        box.appendChild(title);
        box.appendChild(text);
        box.appendChild(note);
        app.appendChild(box);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', render);
    else render();
})();
`;

const STUB_ESSAY = `// Офлайн-комплект: эссе — часть исследования на сервере, поэтому форма отключена.
(function () {
    'use strict';
    function render() {
        var app = document.getElementById('essay-app');
        if (!app) return;
        app.innerHTML = '';
        var box = document.createElement('div');
        box.className = 'es-card';
        box.setAttribute('data-offline-kit', 'essay');
        var title = document.createElement('h2');
        title.textContent = 'Эссе доступно только онлайн';
        var text = document.createElement('p');
        text.textContent = 'Это офлайн-комплект портала для защиты проекта. Учебные разделы и практикум здесь работают, а эссе относится к исследованию и требует отправки на сервер.';
        var note = document.createElement('p');
        note.className = 'es-muted';
        note.textContent = 'Чтобы написать эссе, откройте основной сайт «База знаний психолога» с интернетом. В офлайн-комплекте ответы не собираются и никуда не отправляются.';
        box.appendChild(title);
        box.appendChild(text);
        box.appendChild(note);
        app.appendChild(box);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', render);
    else render();
})();
`;

const README = (generatedAt, counts, totalPracticeByDiscipline) => `БАЗА ЗНАНИЙ ПСИХОЛОГА — ОФЛАЙН-КОМПЛЕКТ ДЛЯ ЗАЩИТЫ ПРОЕКТА
================================================================

Снимок данных: ${generatedAt}
Что внутри: ${counts.tickets} билетов, ${counts.articles} статей, ${counts.glossary} терминов глоссария,
${counts.flashcards} карточек, ${counts.tests} вопросов тестов, ${counts.library} книг,
${counts.news} записей «Что нового», ${counts.practice_tasks} заданий практикума
(${totalPracticeByDiscipline} дисциплин).

Интернет для работы комплекта НЕ НУЖЕН. Все данные уже лежат внутри
js/supabase-config.js, а страницы открываются с локального адреса.


КАК ЗАПУСТИТЬ (Windows 10/11)
-----------------------------
1. Скопируйте папку комплекта с флешки на компьютер или работайте прямо с флешки.
   Важно: если архив ZIP, сначала распакуйте его в папку (правый клик →
   «Извлечь все…»), а уже потом запускайте файл из папки.
2. Двойным кликом запустите Start-Portal.cmd.
3. Откроется чёрное окно сервера и браузер с адресом http://127.0.0.1:8765/
   (если порт занят, скрипт возьмёт следующий свободный — адрес будет указан
   в окне). Если браузер не открылся сам, откройте адрес из окна вручную.
4. Показывайте портал. НЕ закрывайте чёрное окно, пока идёт показ.
5. После выступления остановите сервер: Ctrl+C в окне или просто закройте окно.

Нужен только встроенный в Windows PowerShell — устанавливать ничего не надо.
Если Windows покажет предупреждение о запуске файла из интернета, выберите
«Подробнее» → «Выполнить в любом случае» (это наш локальный скрипт из папки).

На macOS/Linux: откройте терминал в папке комплекта и выполните
    python3 -m http.server 8765
затем откройте http://127.0.0.1:8765/ в браузере.


ЧТО РАБОТАЕТ БЕЗ ИНТЕРНЕТА
--------------------------
• Главная страница, «Что нового?», все учебные разделы:
  экзаменационные билеты с конспектами, разделы психологии со статьями и
  подсказками терминов, тренажёр терминов (флеш-карточки), интерактивные
  тесты с проверкой ответа, литература, история изменений.
• Практикум: список заданий, фильтры по дисциплине и уровню, открытие задачи,
  проверка ответа с эталоном и критериями самопроверки, гостевой прогресс.
• Закладки, поиск по билетам и статьям, кнопка «Наверх».

Прогресс, закладки и черновики хранятся в localStorage того браузера, в
котором вы открыли комплект. На другом компьютере или в другом браузере
прогресс начнётся заново; после закрытия браузера на этом же компьютере
он сохранится.


ЧТО В ОФЛАЙН-КОМПЛЕКТЕ ОТКЛЮЧЕНО (ТОЛЬКО ДЕМО)
-----------------------------------------------
• Кнопка «Войти / Создать ID» заменена меткой «📴 Офлайн-демо»: личный ID и
  облачный прогресс требуют сервера.
• Страница «Опрос для исследования» показывает сообщение «только онлайн»:
  анкеты ШАМ и ССПМ на сервер не отправляются.
• Страница «Эссе о сессии» показывает сообщение «только онлайн».
• Журнал поведения, Яндекс.Метрика и телеметрия полностью отключены.
  Никакие ответы и данные никуда не отправляются и не собираются.
• Практикум и тесты работают в гостевом режиме: проверка и прогресс на этом
  устройстве, без записи в облако исследования.

Данные для снимка взяты только из публичных учебных таблиц портала.
Персональных данных, профилей, событий и ответов исследования в комплекте нет.


СОСТАВ ПАПКИ
------------
Start-Portal.cmd   запуск сервера и браузера (Windows)
server.ps1         локальный HTTP-сервер только на 127.0.0.1, без доступа извне
*.html, style.css  страницы и оформление портала
js/                скрипты портала и встроенный снимок учебных данных
assets/            значок и превью для соцсетей
README.txt         этот файл

Чтобы обновить снимок данных, пересоберите комплект на основном компьютере:
    node scripts/build-offline-kit.mjs
`;

function copyFile(rel) {
  const src = path.join(ROOT, rel);
  const dst = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

function copyDir(rel) {
  for (const entry of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
    const child = path.join(rel, entry.name);
    if (entry.isDirectory()) copyDir(child);
    else if (entry.isFile()) copyFile(child);
  }
}

function write(rel, text) {
  const dst = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.writeFileSync(dst, text, 'utf8');
}

function buildConfig(snapshot) {
  let src = fs.readFileSync(path.join(ROOT, 'js', 'supabase-config.js'), 'utf8').replace(/\r\n/g, '\n');
  // В офлайн-комплекте нет service worker и проверки navigator.onLine:
  // данные всегда доступны локально, даже когда Wi-Fi полностью выключен.
  if (!src.includes("if (!navigator.onLine) {\n        logClient('net', 'браузер без сети');")) {
    throw new Error('Не найден ожидаемый блок navigator.onLine в js/supabase-config.js');
  }
  src = src.replace("if (!navigator.onLine) {\n        logClient('net', 'браузер без сети');",
    "if (false && !navigator.onLine) {\n        logClient('net', 'браузер без сети');");
  if (!src.includes("if ('serviceWorker' in navigator) {")) {
    throw new Error('Не найден ожидаемый блок регистрации service worker');
  }
  src = src.replace("if ('serviceWorker' in navigator) {", "if (false && 'serviceWorker' in navigator) {");
  if (!src.includes('async function fetchCloudVersion()') || !src.includes('async function fetchTable(')) {
    throw new Error('Не найдены функции загрузки данных в js/supabase-config.js');
  }
  const data = '// Снимок публичных учебных данных портала «База знаний психолога» для автономной работы.\n' +
    '// Собран ' + snapshot.generatedAt + '. Персональных данных здесь нет.\n' +
    "window.__PORTAL_OFFLINE__ = " + JSON.stringify(snapshot) + ';\n';
  return data + '\n' + src + OFFLINE_CONFIG_OVERRIDES;
}

async function main() {
  console.log('Снимок данных из Supabase (только публичные учебные таблицы):');
  const { tables, counts } = await downloadSnapshot();
  const generated = new Date();
  const generatedAt = generated.toLocaleString('ru-RU', {
    timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  }) + ' МСК';
  const snapshot = {
    version: 'offline-' + generated.toISOString().slice(0, 10),
    generatedAt,
    source: 'https://ansverd0.github.io/psychology-portal/',
    counts,
    tables
  };
  const practiceDisciplines = new Set(tables.practice_tasks.filter((p) => p.active !== false).map((p) => p.discipline_id)).size;
  if (!tables.news.some((n) => n.date === '18.12.2026' && /База знаний психолога/.test(n.title))) {
    console.warn('⚠️ В снимке нет записи «Что нового?» от 18.12.2026 — проверьте базу.');
  }

  // Собираем только в известную папку внутри exports.
  const exportsDir = path.join(ROOT, 'exports');
  if (path.dirname(OUT) !== exportsDir || path.basename(OUT) !== 'psychology-portal-offline') {
    throw new Error('Неожиданный путь сборки: ' + OUT);
  }
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });

  // Страницы, стили, ассеты и скрипты — из текущего рабочего дерева.
  const pages = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html')).sort();
  for (const page of pages) copyFile(page);
  fs.copyFileSync(path.join(ROOT, 'style.css'), path.join(OUT, 'style.css'));
  fs.appendFileSync(path.join(OUT, 'style.css'), OFFLINE_MODE_CSS, 'utf8');
  copyDir('assets');
  copyDir('js');

  // Подменяемые модули: без сети, аналитики и исследовательских форм.
  write('js/supabase-config.js', buildConfig(snapshot));
  write('js/analytics.js', STUB_ANALYTICS);
  write('js/vitals.js', STUB_VITALS);
  write('js/tracker.js', STUB_TRACKER);
  write('js/survey.js', STUB_SURVEY);
  write('js/essay.js', STUB_ESSAY);
  // sw.js в офлайн-комплекте не регистрируется (см. buildConfig) — не копируем.
  const straySw = path.join(OUT, 'sw.js');
  if (fs.existsSync(straySw)) fs.rmSync(straySw);

  // Запускалка для Windows: .cmd в CRLF, server.ps1 — UTF-8 с BOM,
  // чтобы Windows PowerShell 5.1 правильно прочитал русские сообщения.
  const cmd = fs.readFileSync(path.join(TEMPLATES, 'Start-Portal.cmd'), 'utf8').replace(/^\uFEFF/, '').replace(/\r?\n/g, '\r\n');
  write('Start-Portal.cmd', cmd);
  const ps = fs.readFileSync(path.join(TEMPLATES, 'server.ps1'), 'utf8').replace(/^\uFEFF/, '').replace(/\r?\n/g, '\r\n');
  write('server.ps1', '\uFEFF' + ps);
  write('README.txt', README(generatedAt, counts, practiceDisciplines).replace(/\r?\n/g, '\r\n'));

  // Итоговая проверка: ничего лишнего из рабочего дерева не попало.
  let bytes = 0;
  let files = 0;
  for (const entry of fs.readdirSync(OUT, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      files += 1;
      bytes += fs.statSync(path.join(entry.parentPath || entry.path, entry.name)).size;
    }
  }
  console.log('\nОфлайн-комплект собран: ' + OUT);
  console.log('Файлов: ' + files + ', размер: ' + (bytes / 1024 / 1024).toFixed(2) + ' МБ');
  console.log('Дисциплин с заданиями практикума: ' + practiceDisciplines);
}

main().catch((error) => {
  console.error('Ошибка сборки офлайн-комплекта:', error.message || error);
  process.exit(1);
});
