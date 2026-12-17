// Проверка собранного офлайн-комплекта в headless Chrome с полностью
// заблокированными внешними URL. Запуск:
//   node scripts/build-offline-kit.mjs
//   node scripts/check-offline-kit.mjs
//
// Скрипт сам поднимает server.ps1 из комплекта и проверяет, что страницы
// рисуют встроенные данные, практикум работает в гостевом режиме,
// исследовательские формы честно отключены, а внешних запросов нет.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KIT = path.join(ROOT, 'exports', 'psychology-portal-offline');
const PORT = Number(process.env.OFFLINE_KIT_PORT || 8792);
const BASE = 'http://127.0.0.1:' + PORT + '/';
const SHOTS = path.join(ROOT, '.audit', 'shots');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error('Chrome не найден. Задайте CHROME_PATH.');
  return found;
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      } else if (msg.method) {
        (this.listeners.get(msg.method) || []).forEach((fn) => fn(msg.params));
      }
    });
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    return new CDP(ws);
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('timeout: ' + method));
        }
      }, 60000);
    });
  }
  on(method, fn) {
    this.listeners.set(method, (this.listeners.get(method) || []).concat(fn));
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'eval error');
    }
    return res.result.value;
  }
}

async function waitFor(cdp, expression, timeout = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      if (await cdp.eval('Boolean(' + expression + ')')) return;
    } catch (e) { /* страница ещё переходит */ }
    await sleep(150);
  }
  throw new Error('Не дождались: ' + expression);
}

const checks = [];
function ok(condition, label, detail) {
  checks.push({ pass: Boolean(condition), label, detail });
  console.log((condition ? '  PASS ' : '  FAIL ') + label + (condition || detail === undefined ? '' : ' — ' + JSON.stringify(detail)));
}

if (!fs.existsSync(path.join(KIT, 'js', 'supabase-config.js'))) {
  console.error('Комплект не собран. Сначала: node scripts/build-offline-kit.mjs');
  process.exit(1);
}

const server = spawn('powershell.exe', [
  '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(KIT, 'server.ps1'), '-Port', String(PORT), '-NoBrowser'
], { stdio: 'ignore' });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-kit-'));
const devtoolsPort = 9360 + (process.pid % 300);
const chrome = spawn(findChrome(), [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-sync', '--remote-debugging-port=' + devtoolsPort,
  '--user-data-dir=' + profile, 'about:blank'
], { stdio: 'ignore' });

let cdp = null;
try {
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) {
    try { const r = await fetch(BASE); await r.text(); ready = r.ok; } catch (e) { /* сервер стартует */ }
    if (!ready) await sleep(250);
  }
  if (!ready) throw new Error('Локальный server.ps1 не запустился на порту ' + PORT);

  let version = null;
  for (let i = 0; i < 80 && !version; i++) {
    try { version = await (await fetch('http://127.0.0.1:' + devtoolsPort + '/json/version')).json(); } catch (e) { await sleep(250); }
  }
  if (!version) throw new Error('Chrome не запустился');
  const tab = await (await fetch('http://127.0.0.1:' + devtoolsPort + '/json/new?about:blank', { method: 'PUT' })).json();
  cdp = await CDP.connect(tab.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Log.enable');

  const state = { external: new Set(), errors: [], badLocal: [] };
  let current = '';
  cdp.on('Network.requestWillBeSent', (p) => {
    const u = p.request.url;
    if (/^https?:/i.test(u) && !u.startsWith(BASE)) state.external.add(current + ' → ' + u);
  });
  cdp.on('Runtime.exceptionThrown', (p) => {
    state.errors.push(current + ': ' + (p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  });
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') state.errors.push(current + ': console.error ' + p.args.map((a) => a.value || a.description || '').join(' '));
  });
  cdp.on('Log.entryAdded', (p) => {
    if (p.entry.level === 'error') state.errors.push(current + ': log ' + p.entry.text + ' ' + (p.entry.url || ''));
  });
  cdp.on('Network.responseReceived', (p) => {
    if (p.response.url.startsWith(BASE) && p.response.status >= 400) state.badLocal.push(current + ': ' + p.response.status + ' ' + p.response.url);
  });

  // Внешние адреса заблокированы на уровне сети: комплект обязан работать без них.
  await cdp.send('Network.setBlockedURLs', { urls: ['https://*', '*://mc.yandex.ru/*'] });
  const viewport = (w, h, mobile = false) => cdp.send('Emulation.setDeviceMetricsOverride', {
    width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile, screenWidth: w, screenHeight: h
  });
  async function goto(page, waitExpr, timeout = 15000) {
    current = page;
    await cdp.eval('window.__offlineErrors = []; true');
    await cdp.send('Page.navigate', { url: BASE + page });
    if (waitExpr) await waitFor(cdp, waitExpr, timeout);
    await sleep(250);
  }
  async function shot(name) {
    fs.mkdirSync(SHOTS, { recursive: true });
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, name), Buffer.from(data, 'base64'));
  }

  await viewport(1440, 900);
  console.log('\nГлавная');
  await goto('index.html', 'document.querySelectorAll(".menu-item").length === 8');
  const index = await cdp.eval(`(() => {
    const tile = (href) => [...document.querySelectorAll('.menu-item')].find((a) => a.getAttribute('href') === href);
    const practice = tile('practice.html');
    const news = tile('news.html');
    const badge = document.querySelector('.portal-offline-badge');
    return {
      title: document.title,
      h1: (document.querySelector('header h1') || {}).innerText || '',
      footer: (document.querySelector('.site-footer__brand-title') || {}).innerText || '',
      items: document.querySelectorAll('.menu-item').length,
      practiceBadges: practice ? [...practice.querySelectorAll('.badge')].map((b) => b.innerText.trim()) : null,
      newsDate: news ? news.innerText : '',
      offlineBadge: badge ? badge.innerText.trim() : null,
      hasLoginButton: Boolean(document.getElementById('btn-open-auth-modal')),
      consentBanner: Boolean(document.getElementById('consent-banner')),
      loadError: Boolean(document.querySelector('[data-load-error]'))
    };
  })()`);
  ok(/^База знаний психолога/.test(index.title), 'вкладка называется «База знаний психолога»', index.title);
  ok(index.h1.trim() === 'База знаний психолога' && index.footer.trim() === 'База знаний психолога', 'новое имя в шапке и подвале', index);
  ok(index.items === 8 && index.practiceBadges && index.practiceBadges.length === 0, 'восемь плиток, у практикума нет метки «Новое»', index);
  ok(/18\.12\.2026/.test(index.newsDate) && /56 заданий/.test(index.newsDate), 'карточка «Что нового?» показывает свежую сводку и дату', index.newsDate);
  ok(/Офлайн-демо/.test(index.offlineBadge || '') && !index.hasLoginButton, 'вместо входа — метка «Офлайн-демо»', index);
  ok(!index.consentBanner && !index.loadError, 'нет баннера Метрики и ошибок загрузки', index);
  await shot('offline-kit-index-1440.png');

  console.log('\nБилеты и литература');
  await goto('tickets.html', 'document.querySelectorAll(".question-nav-btn").length > 0');
  const tickets = await cdp.eval(`({
    groups: appDatabase.tickets.length,
    questions: appDatabase.tickets.reduce((n, g) => n + g.questions.length, 0),
    library: appDatabase.library.length,
    text: ((document.querySelector('.ticket-viewer .content-text') || {}).innerText || '').length,
    loadError: Boolean(document.querySelector('[data-load-error]'))
  })`);
  ok(tickets.questions === 380 && tickets.groups === 15, 'загружены все 380 билетов по 15 дисциплинам', tickets);
  ok(tickets.text > 200 && !tickets.loadError, 'конспект билета отрисован', tickets.text);
  await shot('offline-kit-tickets-1440.png');

  console.log('\nРазделы психологии');
  await goto('sections.html', 'document.querySelector(".section-viewer .content-text")');
  const sections = await cdp.eval(`({
    articles: appDatabase.sections.reduce((n, g) => n + g.articles.length, 0),
    glossary: Object.keys(appGlossary).length,
    text: ((document.querySelector('.section-viewer .content-text') || {}).innerText || '').length
  })`);
  ok(sections.articles === 196 && sections.glossary === 365, '196 статей и 365 терминов глоссария на месте', sections);
  ok(sections.text > 200, 'статья открыта и видна', sections.text);

  console.log('\nТренажёр терминов');
  await goto('cards.html', 'document.querySelectorAll("#cards-discipline-tiles .mobile-tile-btn").length > 0');
  const cards = await cdp.eval(`({ count: appDatabase.flashcards.length, term: ((document.getElementById('term-text') || {}).innerText || '').trim(), card: Boolean(document.querySelector('.flash-card')) })`);
  ok(cards.count === 1192 && cards.card && cards.term.length > 1, '1192 карточки, первая карточка отрисована', cards);

  console.log('\nИнтерактивные тесты');
  await goto('tests.html', 'document.querySelector("#quiz-question") && document.querySelector("#quiz-question").innerText.length > 10');
  const tests = await cdp.eval(`({ count: appDatabase.tests.length, question: document.getElementById('quiz-question').innerText.trim().slice(0, 80), options: document.querySelectorAll('#quiz-options button').length })`);
  ok(tests.count === 632 && tests.options >= 2, '632 вопроса загружены, тест показывает варианты', tests);
  await cdp.eval(`document.querySelector('#quiz-options button').click()`);
  await sleep(250);
  const quiz = await cdp.eval(`({ answered: Boolean(document.querySelector('#quiz-options .correct, #quiz-options .wrong')), next: getComputedStyle(document.getElementById('quiz-next-btn')).display })`);
  ok(quiz.answered && quiz.next !== 'none', 'ответ проверяется, кнопка «Следующий вопрос» появляется', quiz);

  console.log('\nЛитература и новости');
  await goto('library.html', 'document.querySelectorAll("#books-container .menu-item").length > 0');
  const library = await cdp.eval(`({ source: appDatabase.library.length, dom: document.querySelectorAll('#books-container .menu-item').length })`);
  ok(library.source === 20 && library.dom === 20, 'каталог литературы показывает все 20 книг', library);
  await goto('news.html', 'document.querySelectorAll("#news-timeline > div").length > 0');
  const news = await cdp.eval(`(() => { const cards = [...document.querySelectorAll('#news-timeline > div')]; return { count: cards.length, first: cards[0].innerText, items: cards[0].querySelectorAll('li').length }; })()`);
  ok(news.count === 12 && /18\.12\.2026/.test(news.first) && /База знаний психолога/.test(news.first) && news.items >= 4, '12 записей, первая — свежий релиз от 18.12.2026', { count: news.count, items: news.items, first: news.first.slice(0, 160) });
  await shot('offline-kit-news-1440.png');

  console.log('\nПрактикум (гостевой режим, без сети)');
  await goto('practice.html', 'document.querySelectorAll("[data-practice-task]").length > 0');
  const practice = await cdp.eval(`({ source: appDatabase.practice.length, cards: document.querySelectorAll('[data-practice-task]').length, progress: (document.getElementById('practice-progress') || {}).textContent || '', badge: ((document.querySelector('.portal-offline-badge') || {}).innerText || '').trim(), login: Boolean(document.getElementById('btn-open-auth-modal')) })`);
  ok(practice.source === 56 && practice.cards === 56 && /Решено\s+0\s+из\s+56/.test(practice.progress), '56 заданий, прогресс «Решено 0 из 56»', practice);
  ok(/Офлайн-демо/.test(practice.badge) && !practice.login, 'в шапке практикума метка офлайн-режима', practice);
  await shot('offline-kit-practice-1440.png');

  let answeredChoice = false;
  for (let i = 0; i < 12 && !answeredChoice; i++) {
    await cdp.eval(`document.querySelectorAll('[data-practice-open-task]')[${i}].click()`);
    await waitFor(cdp, '(() => { const v = document.querySelector("[data-practice-task-view]"); return v && !v.hidden && v.innerText.length > 120; })()', 8000);
    const hasChoice = await cdp.eval('Boolean(document.querySelector("#practice-task-view input[name=\\"practice-choice\\"]"))');
    if (!hasChoice) {
      await cdp.eval(`document.querySelector('#practice-task-view [data-practice-back]').click()`);
      await sleep(250);
      continue;
    }
    await cdp.eval(`(() => { document.querySelector('#practice-task-view input[name="practice-choice"]').click(); document.querySelector('#practice-task-view [data-practice-check]').click(); return true; })()`);
    await waitFor(cdp, '(() => { const r = document.querySelector("#practice-task-view [data-practice-result]"); return r && !r.hidden && r.innerText.trim().length > 5; })()', 8000);
    const guest = await cdp.eval(`(() => {
      const r = document.querySelector('#practice-task-view [data-practice-result]');
      const note = document.querySelector('#practice-task-view [data-practice-guest-note]');
      return { verdict: ((r.querySelector('.practice-result__verdict') || {}).textContent || '').trim(), guestNote: note ? note.innerText.trim().slice(0, 140) : '', progress: (document.getElementById('practice-progress') || {}).textContent || '', saved: localStorage.getItem('research_user_key') };
    })()`);
    ok(/^(Верно|Неверно)$/.test(guest.verdict) && guest.guestNote.length > 0 && !guest.saved, 'гостевой ответ проверен локально, плашка «на этом устройстве» видна', guest);
    ok(/Решено\s+1\s+из\s+56/.test(guest.progress), 'гостевой прогресс обновился до «Решено 1 из 56»', guest.progress);
    answeredChoice = true;
    await cdp.eval(`document.querySelector('#practice-task-view [data-practice-back]').click()`);
    await sleep(250);
  }
  ok(answeredChoice, 'найдено задание с выбором ответа для гостевой проверки');
  await cdp.send('Page.reload');
  await waitFor(cdp, 'document.querySelectorAll("[data-practice-task]").length > 0', 15000);
  const persisted = await cdp.eval(`(document.getElementById('practice-progress') || {}).textContent || ''`);
  ok(/Решено\s+1\s+из\s+56/.test(persisted), 'после перезагрузки страницы прогресс сохраняется в браузере', persisted);
  await shot('offline-kit-practice-progress-1440.png');

  console.log('\nСтраницы исследования и служебные страницы');
  await goto('survey.html', 'document.querySelector("[data-offline-kit=\\"survey\\"]")');
  const survey = await cdp.eval(`({ text: document.getElementById('survey-app').innerText.trim(), inputs: document.querySelectorAll('#survey-app input, #survey-app select, #survey-app textarea').length })`);
  ok(/доступен только онлайн/i.test(survey.text) && survey.inputs === 0, 'опрос честно показывает «только онлайн», формы нет', survey);
  await goto('essay.html', 'document.querySelector("[data-offline-kit=\\"essay\\"]")');
  const essay = await cdp.eval(`({ text: document.getElementById('essay-app').innerText.trim(), inputs: document.querySelectorAll('#essay-app input, #essay-app select, #essay-app textarea').length })`);
  ok(/доступно только онлайн/i.test(essay.text) && essay.inputs === 0, 'эссе честно показывает «только онлайн», формы нет', essay);
  for (const page of ['privacy.html', 'offline.html']) {
    await goto(page, 'document.body && document.body.innerText.length > 100');
    const brand = await cdp.eval(`({ title: document.title, footer: (document.querySelector('.site-footer__brand-title') || {}).innerText || '' })`);
    ok(/База знаний психолога/.test(brand.title), page + ': новое название в заголовке', brand);
  }

  console.log('\nМобильная главная 390×844');
  await viewport(390, 844, true);
  await goto('index.html', 'document.querySelectorAll(".menu-item").length === 8');
  const mobile = await cdp.eval(`(() => {
    const badge = document.querySelector('.portal-offline-badge').getBoundingClientRect();
    const cards = [...document.querySelectorAll('.menu-item')].map((a) => a.getBoundingClientRect());
    return { overflow: document.documentElement.scrollWidth - innerWidth, badgeRight: Math.round(badge.right), badgeLeft: Math.round(badge.left), vw: innerWidth, cardsInView: cards.every((r) => r.left >= -1 && r.right <= innerWidth + 1) };
  })()`);
  ok(mobile.overflow <= 1 && mobile.badgeRight <= mobile.vw && mobile.badgeLeft >= 0 && mobile.cardsInView, 'на телефоне нет переполнения, метка и плитки в экране', mobile);
  await shot('offline-kit-index-390.png');

  console.log('\nСеть и ошибки');
  ok(state.external.size === 0, 'ни одного внешнего HTTP-запроса (сеть заблокирована)', [...state.external].slice(0, 10));
  ok(state.badLocal.length === 0, 'все локальные файлы комплекта отданы со статусом 200', state.badLocal.slice(0, 10));
  ok(state.errors.length === 0, 'нет ошибок JS и console.error на страницах', state.errors.slice(0, 10));
} finally {
  try { if (cdp) await cdp.send('Browser.close'); } catch (e) { /* браузер уже закрыт */ }
  await sleep(500);
  try { chrome.kill(); } catch (e) { /* уже завершён */ }
  try { server.kill(); } catch (e) { /* уже завершён */ }
  for (let i = 0; i < 20; i++) {
    try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch (e) { await sleep(250); }
  }
}

const failed = checks.filter((c) => !c.pass);
console.log('\nИтог: ' + (checks.length - failed.length) + '/' + checks.length + ' проверок, ошибок: ' + failed.length);
process.exit(failed.length ? 1 : 0);
