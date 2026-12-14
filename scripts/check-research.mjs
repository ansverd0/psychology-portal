// Проверка исследовательской схемы: RPC, RLS, подсчёт шкал.
// Запуск: node scripts/check-research.mjs
// Создаёт тестовый ключ, прогоняет все RPC и удаляет данные через service_role.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = {};
for (const line of fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([^#=]+)=(.*)$/);
  if (m) env[m[1].trim()] = m[2].trim();
}

const url = env.SUPABASE_URL;
const service = env.SUPABASE_SERVICE_ROLE;
const anon = fs.readFileSync(path.join(root, 'js/supabase-config.js'), 'utf8')
  .match(/sb_publishable_[A-Za-z0-9_-]+/)?.[0];

if (!url || !anon || !service) {
  console.error('Не найдены URL / publishable key / service_role');
  process.exit(1);
}

const key = `dsh-research-${Date.now().toString(36)}`;
const windowGroup = `z${Date.now().toString(36)}`;
const results = [];

function check(name, actual, expected, detail = '') {
  const ok = expected(actual);
  const shown = JSON.stringify(actual) ?? String(actual);
  results.push({ name, actual: shown.slice(0, 90), ok, detail });
}

async function req(method, endpoint, { body, token = anon, prefer } = {}) {
  const headers = { apikey: token, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${url}/rest/v1/${endpoint}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* текст ошибки */ }
  return { status: res.status, text, json };
}

const answerSet = (count, value) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [String(i + 1), value]));

try {
  // 1. Профиль создаётся как на сайте — анонимно
  let r = await req('POST', 'users_profiles', { body: { user_key: key } });
  check('anon создаёт профиль', r.status, (s) => s >= 200 && s < 300, r.text.slice(0, 100));

  r = await req('POST', 'rpc/set_course', { body: { p_key: key, p_course: 2 } });
  check('set_course', r.status, (s) => s === 204 || s === 200, r.text.slice(0, 100));

  r = await req('POST', 'rpc/set_group', { body: { p_key: key, p_group: '821' } });
  check('set_group', r.status, (s) => s === 200, r.text.slice(0, 100));
  check('set_group вернул курс', r.json, (v) => v === 2);

  r = await req('POST', 'rpc/set_group', { body: { p_key: key, p_group: '999' } });
  check('несуществующая группа отклонена', r.status, (s) => s >= 400);

  // 2. ШАМ: все ответы «3» → каждая шкала 12
  r = await req('POST', 'rpc/submit_instrument', {
    body: { p_key: key, p_instrument: 'sham', p_answers: answerSet(28, 3), p_duration_ms: 300000 },
  });
  const sham = r.json;
  check('ШАМ принят', r.status, (s) => s === 200, r.text.slice(0, 120));
  check('ШАМ: 7 шкал', sham ? Object.keys(sham).length : 0, (n) => n === 7);
  check('ШАМ: все шкалы = 12', sham ? Object.values(sham).every((v) => v === 12) : false, (b) => b === true);

  // 3. ССПМ: все ответы «верно» (1) → сумма положительных ключей
  r = await req('POST', 'rpc/submit_instrument', {
    body: { p_key: key, p_instrument: 'sspm', p_answers: answerSet(46, 1), p_duration_ms: 400000 },
  });
  const sspm = r.json;
  check('ССПМ принят', r.status, (s) => s === 200, r.text.slice(0, 120));
  check('ССПМ: 7 шкал', sspm ? Object.keys(sspm).length : 0, (n) => n === 7);
  check('ССПМ планирование = 7', sspm?.planning, (v) => v === 7);
  check('ССПМ моделирование = 2', sspm?.modeling, (v) => v === 2);
  check('ССПМ программирование = 6', sspm?.programming, (v) => v === 6);
  check('ССПМ результаты = 2', sspm?.results, (v) => v === 2);
  check('ССПМ гибкость = 6', sspm?.flexibility, (v) => v === 6);
  check('ССПМ самостоятельность = 8', sspm?.autonomy, (v) => v === 8);
  check('ССПМ общий = 26', sspm?.overall, (v) => v === 26);

  // 4. Повторная отправка не создаёт вторую запись
  r = await req('POST', 'rpc/submit_instrument', {
    body: { p_key: key, p_instrument: 'sham', p_answers: answerSet(28, 5) },
  });
  check('повторная отправка не падает', r.status, (s) => s === 200, r.text.slice(0, 100));

  r = await req('GET', `instrument_responses?user_key=eq.${key}&select=instrument,scales`, { token: service });
  check('записей методик ровно 2', r.json?.length, (n) => n === 2);
  check('первая версия ШАМ сохранена', r.json?.find((x) => x.instrument === 'sham')?.scales?.cognitive, (v) => v === 12);

  // 5. События: event_id делает приём идемпотентным (db/2026-11-15_footprint_v1.sql)
  const batch = [
    { event_id: 'dsh-ev-0001', page: 'index', event: 'page_view', ts: new Date().toISOString(), dwell_ms: 12000, scroll_pct: 40 },
    { event_id: 'dsh-ev-0002', page: 'tickets', event: 'article_open', ts: new Date().toISOString(), dwell_ms: 90000, scroll_pct: 80, meta: { id: '42' } },
    { event_id: 'dsh-ev-0003', page: 'tests', event: 'test_complete', ts: new Date().toISOString(), meta: { score: 7, total: 10 } },
  ];
  r = await req('POST', 'rpc/log_events', { body: { p_key: key, p_session: 'test-session-0001', p_events: batch } });
  check('log_events вернул 3', r.json, (n) => n === 3, r.text.slice(0, 100));

  // Ретрай того же батча (потерянный ответ сервера) не создаёт копий
  r = await req('POST', 'rpc/log_events', { body: { p_key: key, p_session: 'test-session-0001', p_events: batch } });
  check('повторный батч с теми же event_id отброшен', r.json, (n) => n === 0, r.text.slice(0, 100));

  // Старый клиент без event_id по-прежнему пишется
  r = await req('POST', 'rpc/log_events', {
    body: { p_key: key, p_session: 'test-session-0001', p_events: [{ page: 'index', event: 'page_view', ts: new Date().toISOString() }] },
  });
  check('событие без event_id принято (старый клиент)', r.json, (n) => n === 1, r.text.slice(0, 100));

  r = await req('POST', 'rpc/log_events', {
    body: { p_key: key, p_session: 'test-session-0001', p_events: [{ page: 'index', event: 'BAD EVENT', ts: 'x' }] },
  });
  check('мусорное событие отброшено', r.json, (n) => n === 0);

  r = await req('GET', `events?user_key=eq.${key}&select=event`, { token: service });
  check('в базе 4 события', r.json?.length, (n) => n === 4);

  r = await req('GET', `events?user_key=eq.${key}&select=event`);
  check('anon не читает чужие события', r.json?.length, (n) => n === 0 || n === undefined);

  // 5.1. Практикум: задания, попытки, прогресс
  r = await req('GET', 'practice_tasks?select=id,kind,correct_index,criteria&active=eq.true&order=sort_order', { token: service });
  const practiceTasks = Array.isArray(r.json) ? r.json : [];
  const practiceChoice = practiceTasks.find((t) => t.kind === 'choice');
  const practiceOpen = practiceTasks.find((t) => t.kind === 'open');
  check('в базе есть задачи практикума', Boolean(practiceChoice && practiceOpen), (b) => b === true);

  r = await req('POST', 'rpc/submit_practice_attempt', {
    body: {
      p_key: key,
      p_task_id: practiceChoice?.id ?? 0,
      p_answer: { choice: practiceChoice?.correct_index ?? 0 },
      p_duration_ms: 60000,
    },
  });
  check('choice-попытка: is_correct соответствует correct_index', r.json?.is_correct, (v) => v === true && typeof v === 'boolean', r.text.slice(0, 100));

  r = await req('POST', 'rpc/submit_practice_attempt', {
    body: {
      p_key: key,
      p_task_id: practiceOpen?.id ?? 0,
      p_answer: { text: 'Открытый ответ достаточной длины для проверки сохранения попытки практикума.' },
      p_self_score: 3,
      p_duration_ms: 90000,
    },
  });
  const openMax = (practiceOpen?.criteria?.length ?? 0) * 2;
  check('open-попытка: self_score и max_score сохранены', r.json?.self_score === 3 && r.json?.max_score === openMax, (b) => b === true, r.text.slice(0, 100));

  r = await req('GET', `practice_attempts?user_key=eq.${key}&select=task_id,self_score,max_score,is_correct`, { token: service });
  check('обе попытки практикума сохранены', r.json?.length, (n) => n === 2);

  r = await req('POST', 'rpc/practice_progress', { body: { p_key: key } });
  check('practice_progress: attempts >= 1', Array.isArray(r.json) && r.json.length >= 1 && r.json.every((x) => x.attempts >= 1), (b) => b === true, r.text.slice(0, 100));

  r = await req('POST', 'rpc/practice_progress', { body: { p_key: 'no-such-key-xyz' } });
  check('практикум: неизвестный ключ отклонён', r.status, (s) => s >= 400);

  // 6. Тест знаний
  r = await req('POST', 'rpc/log_quiz_result', {
    body: { p_key: key, p_discipline: 'general-psych', p_score: 7, p_total: 10 },
  });
  check('log_quiz_result = 70', r.json, (n) => n === 70);

  // 7. Эссе
  const long = 'Это осмысленный текст достаточной длины для проверки сохранения эссе.';
  r = await req('POST', 'rpc/submit_essay', {
    body: { p_key: key, p_motive: long, p_emotion: long, p_evaluation: long, p_regulation: long },
  });
  check('эссе сохранено', r.status, (s) => s === 200, r.text.slice(0, 100));

  r = await req('POST', 'rpc/submit_essay', {
    body: { p_key: key, p_motive: 'коротко', p_emotion: long, p_evaluation: long, p_regulation: long },
  });
  check('короткое эссе отклонено', r.status, (s) => s >= 400);

  r = await req('POST', 'rpc/submit_essay', {
    body: {
      p_key: key,
      p_motive: long + ' (повтор)',
      p_emotion: long + ' (повтор)',
      p_evaluation: long + ' (повтор)',
      p_regulation: long + ' (повтор)',
    },
  });
  check('повторное эссе не падает', r.status, (s) => s === 200, r.text.slice(0, 100));

  r = await req('GET', `session_essays?user_key=eq.${key}&select=id,word_count`, { token: service });
  check('эссе ровно одно', r.json?.length, (n) => n === 1);

  r = await req('POST', 'rpc/essay_state', { body: { p_key: key } });
  check('essay_state: эссе отмечено', r.json?.essay_done, (v) => v === true, r.text.slice(0, 100));
  check('essay_state: флаг essay_submitted', r.json?.essay_submitted, (v) => v === true, r.text.slice(0, 100));
  check('essay_state: окно и источник возвращены', Boolean(r.json?.open_at && r.json?.close_at && /^(deadlines|fallback)$/.test(r.json?.window_source || '')), (b) => b === true, r.text.slice(0, 100));

  // 8. Флаги профиля
  r = await req('GET', `users_profiles?user_key=eq.${key}&select=course,group_code,survey_done,essay_done,tests_completed_count,is_test`, { token: service });
  const p = r.json?.[0];
  check('новый профиль не тестовый', p?.is_test, (v) => v === false);
  check('курс записан', p?.course, (v) => v === 2);
  check('группа записана', p?.group_code, (v) => v === '821');
  check('survey_done', p?.survey_done, (v) => v === true);
  check('essay_done', p?.essay_done, (v) => v === true);
  check('счётчик тестов = 1', p?.tests_completed_count, (v) => v === 1);

  // 9. Состояние опроса
  r = await req('POST', 'rpc/survey_state', { body: { p_key: key } });
  check('survey_state: обе методики', r.json?.sham_done && r.json?.sspm_done, (b) => b === true);
  check('survey_state: группа', r.json?.group_code, (v) => v === '821');

  // 10. Неизвестный ключ отклоняется
  r = await req('POST', 'rpc/log_events', {
    body: { p_key: 'no-such-key-xyz', p_session: 'test-session-0002', p_events: batch },
  });
  check('неизвестный ключ отклонён', r.status, (s) => s >= 400);

  // 11. Окно эссе: запасное правило и правило по дедлайну группы
  r = await req('PATCH', `users_profiles?user_key=eq.${key}`, {
    token: service,
    body: { group_code: windowGroup, course: null },
  });
  check('профиль переведён в тестовую группу', r.status, (s) => s >= 200 && s < 300, r.text.slice(0, 100));

  r = await req('POST', 'rpc/essay_state', { body: { p_key: key } });
  check('окно эссе: запасное правило без дедлайнов', r.json?.window_source, (v) => v === 'fallback', r.text.slice(0, 100));
  check('окно эссе: открывается 30.01.2027', new Date(r.json?.open_at).getTime(), (v) => v === Date.parse('2027-01-30T00:00:00+03:00'));
  check('окно эссе: закрывается 16.02.2027 00:00 МСК', new Date(r.json?.close_at).getTime(), (v) => v === Date.parse('2027-02-16T00:00:00+03:00'));

  r = await req('POST', 'deadlines', {
    token: service,
    body: {
      group_code: windowGroup,
      course: 2,
      discipline_id: 'general-psych',
      kind: 'exam',
      due_at: new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString(),
    },
  });
  check('тестовый дедлайн создан', r.status, (s) => s >= 200 && s < 300, r.text.slice(0, 100));

  r = await req('POST', 'rpc/essay_state', { body: { p_key: key } });
  check('окно эссе: считается по последнему экзамену группы', r.json?.window_source, (v) => v === 'deadlines', r.text.slice(0, 100));
  check('окно эссе: открыто сразу после сессии', r.json?.is_open, (v) => v === true, r.text.slice(0, 100));
  check('окно эссе: доступно 14 дней', new Date(r.json?.close_at).getTime() - new Date(r.json?.open_at).getTime(), (v) => v === 14 * 24 * 3600 * 1000);
} catch (e) {
  console.error('Ошибка проверки:', e);
  process.exitCode = 1;
} finally {
  // Чистка: каскад удалит responses/events по FK
  await req('DELETE', `practice_attempts?user_key=eq.${key}`, { token: service });
  await req('DELETE', `session_essays?user_key=eq.${key}`, { token: service });
  await req('DELETE', `quiz_results?user_key=eq.${key}`, { token: service });
  await req('DELETE', `deadlines?group_code=eq.${windowGroup}`, { token: service });
  await req('DELETE', `users_profiles?user_key=eq.${key}`, { token: service });
}

console.table(results.map((r) => ({ test: r.name, value: r.actual, ok: r.ok ? 'PASS' : 'FAIL' })));
if (results.some((r) => !r.ok)) process.exitCode = 1;
