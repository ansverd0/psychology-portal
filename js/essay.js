// Эссе о сессии: 4 вопроса, окно по дате/дедлайну группы, одна отправка на ключ.
// Пишет в session_essays через RPC submit_essay; состояние окна отдаёт essay_state.

(function () {
    'use strict';

    var KEY_STORE = 'research_user_key';
    var DRAFT_PREFIX = 'hub_essay_draft_v1:';
    var SUBMITTED_PREFIX = 'essay_submitted:';
    var MIN_LEN = 30;
    var MAX_LEN = 4000;
    var app = document.getElementById('essay-app');

    var FIELDS = [
        {
            key: 'motive',
            label: '1. Зачем вам этот материал? Что вы хотели получить, когда открывали портал?'
        },
        {
            key: 'emotion',
            label: '2. Что вы чувствовали, когда готовились и сдавали сессию?'
        },
        {
            key: 'evaluation',
            label: '3. Как вы оцениваете свою подготовку и результат?'
        },
        {
            key: 'regulation',
            label: '4. Что вы делали, чтобы справиться? Что помогло или помешало?'
        }
    ];

    var state = {
        key: null,
        meta: null,
        draft: {},
        busy: false
    };

    // ---------- утилиты ----------

    function make(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
    }

    function clearApp() {
        while (app.firstChild) app.removeChild(app.firstChild);
        app.removeAttribute('aria-busy');
    }

    function setView(name) {
        app.setAttribute('data-essay-state', name);
    }

    function card(title, text) {
        var box = make('div', 'es-card');
        if (title) box.appendChild(make('h2', null, title));
        if (text) box.appendChild(make('p', null, text));
        return box;
    }

    function showError(node, message) {
        node.textContent = message || '';
        node.hidden = !message;
    }

    function getSavedKey() {
        var raw = null;
        try { raw = localStorage.getItem(KEY_STORE); } catch (e) { /* ignore */ }
        return raw ? String(raw).trim() : null;
    }

    function draftKey() {
        return DRAFT_PREFIX + state.key;
    }

    function submittedKey() {
        return SUBMITTED_PREFIX + state.key;
    }

    function isLocallySubmitted() {
        try { return localStorage.getItem(submittedKey()) === '1'; } catch (e) { return false; }
    }

    function loadDraft() {
        var raw = null;
        try { raw = localStorage.getItem(draftKey()); } catch (e) { /* ignore */ }
        if (!raw) return;
        try {
            var parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                FIELDS.forEach(function (field) {
                    if (typeof parsed[field.key] === 'string') {
                        state.draft[field.key] = parsed[field.key].slice(0, MAX_LEN);
                    }
                });
            }
        } catch (e) { /* битый черновик игнорируем */ }
    }

    function saveDraft() {
        if (!state.key) return;
        try {
            localStorage.setItem(draftKey(), JSON.stringify(state.draft));
        } catch (e) { /* приватный режим */ }
    }

    function clearDraft() {
        try { localStorage.removeItem(draftKey()); } catch (e) { /* ignore */ }
    }

    function rpc(name, params, timeoutMs) {
        if (typeof supabaseClient === 'undefined' || !supabaseClient) {
            return Promise.reject(new Error('Сервер недоступен. Проверьте соединение и обновите страницу.'));
        }

        var query = supabaseClient.rpc(name, params);
        var timer = null;

        if (typeof AbortController !== 'undefined' && typeof query.abortSignal === 'function') {
            var controller = new AbortController();
            query = query.abortSignal(controller.signal);
            var limit = timeoutMs || 10000;
            timer = setTimeout(function () { controller.abort(); }, limit);
        }

        return query.then(function (res) {
            if (timer) clearTimeout(timer);
            if (res.error) throw new Error(res.error.message || 'Ошибка сервера');
            return res.data;
        }, function (error) {
            if (timer) clearTimeout(timer);
            throw error;
        });
    }

    function formatDay(iso) {
        var date = new Date(iso);
        if (isNaN(date.getTime())) return String(iso || '');
        try {
            return new Intl.DateTimeFormat('ru-RU', {
                day: 'numeric',
                month: 'long',
                year: 'numeric',
                timeZone: 'Europe/Moscow'
            }).format(date);
        } catch (e) {
            return date.toLocaleDateString('ru-RU');
        }
    }

    function lastDayOfWindow(closeAt) {
        var close = new Date(closeAt);
        if (isNaN(close.getTime())) return closeAt;
        return new Date(close.getTime() - 24 * 60 * 60 * 1000).toISOString();
    }

    function track(name, meta) {
        try {
            if (window.PsyTracker && typeof window.PsyTracker.event === 'function') {
                window.PsyTracker.event(name, meta);
            }
        } catch (e) { /* журнал не должен ломать форму */ }
    }

    // ---------- экраны ----------

    function renderLoading() {
        clearApp();
        setView('loading');
        var box = card('Эссе о сессии', 'Загружаем…');
        app.appendChild(box);
    }

    function renderNoKey() {
        clearApp();
        setView('no-key');
        var box = card('Нужен анонимный ключ',
            'Эссе сохраняется под тем же анонимным ключом, что и опрос — без ФИО, почты и номера группы. Создайте или введите ключ на главной странице.');

        var main = make('a', 'es-btn es-btn--primary', 'Перейти на главную');
        main.href = 'index.html';
        box.appendChild(main);

        var survey = make('a', 'es-btn', 'Открыть опрос');
        survey.href = 'survey.html';
        survey.style.marginTop = '10px';
        box.appendChild(survey);

        app.appendChild(box);
    }

    function renderError(error) {
        clearApp();
        setView('error');
        var message = (error && error.message) ? error.message : 'ошибка сети';
        var unknown = /unknown user_key/i.test(message);
        var box = card(unknown ? 'Ключ не найден' : 'Не удалось открыть эссе',
            unknown
                ? 'Ключ не найден на сервере. Проверьте написание ключа на главной странице или создайте новый.'
                : 'Сервер не ответил: ' + message + '. Проверьте соединение и попробуйте ещё раз.');

        if (!unknown) {
            var retry = make('button', 'es-btn es-btn--primary', 'Повторить');
            retry.type = 'button';
            retry.setAttribute('data-essay-retry', '');
            retry.addEventListener('click', loadState);
            box.appendChild(retry);
        }

        var back = make('a', 'es-btn', 'Вернуться на главную');
        back.href = 'index.html';
        back.style.marginTop = '10px';
        box.appendChild(back);
        app.appendChild(box);
    }

    function renderDone() {
        clearApp();
        setView('submitted');
        try { localStorage.setItem(submittedKey(), '1'); } catch (e) { /* ignore */ }
        clearDraft();

        var box = card('Эссе отправлено',
            'Спасибо! Ответ сохранён. Это одно эссе на ваш ключ — повторно заполнять его не нужно.');
        var link = make('a', 'es-btn es-btn--primary', 'Вернуться на портал');
        link.href = 'index.html';
        box.appendChild(link);
        app.appendChild(box);
    }

    function renderWindow(meta) {
        clearApp();
        setView('closed');
        var now = meta.server_now ? new Date(meta.server_now) : new Date();
        var open = new Date(meta.open_at);
        var close = new Date(meta.close_at);
        var after = !isNaN(close.getTime()) && now.getTime() >= close.getTime();
        var before = !isNaN(open.getTime()) && now.getTime() < open.getTime();

        var title = after ? 'Окно эссе завершилось' : 'Эссе ещё не открыто';
        var text;
        if (before) {
            text = 'Эссе откроется ' + formatDay(meta.open_at) + ' и будет доступно до ' +
                formatDay(lastDayOfWindow(meta.close_at)) +
                ' включительно. Это вторая часть исследования — четыре вопроса о том, как прошла подготовка и сессия.';
        } else {
            text = 'Эссе можно было заполнить до ' + formatDay(lastDayOfWindow(meta.close_at)) +
                '. Если вы уже отправили его, ответ сохранён.';
        }

        var box = card(title, text);
        if (before) {
            box.appendChild(make('p', 'es-muted',
                'Ссылка на эссе появится в главном меню, когда окно откроется.'));
        }
        var link = make('a', 'es-btn es-btn--primary', 'Вернуться на портал');
        link.href = 'index.html';
        box.appendChild(link);
        app.appendChild(box);
    }

    function renderForm() {
        clearApp();
        setView('open');

        var box = card('Эссе о сессии',
            'Ответьте на четыре вопроса о том, как прошла подготовка и сессия. Это последняя часть исследования; ответы сохраняются под анонимным ключом.');

        var notice = make('p', 'es-notice');
        notice.setAttribute('role', 'note');
        notice.textContent = 'Не указывайте ФИО и названия групп — эссе должно оставаться анонимным.';
        box.appendChild(notice);

        var form = make('form');
        form.setAttribute('data-essay-form', '');
        form.noValidate = true;
        box.appendChild(form);

        var inputs = {};
        var fields = {};

        FIELDS.forEach(function (field) {
            var wrap = make('div', 'es-field');
            wrap.setAttribute('data-essay-row', field.key);

            var label = make('label', null, field.label);
            label.setAttribute('for', 'essay-' + field.key);
            wrap.appendChild(label);

            var area = document.createElement('textarea');
            area.id = 'essay-' + field.key;
            area.setAttribute('data-essay-field', field.key);
            area.maxLength = MAX_LEN;
            area.rows = 5;
            area.placeholder = 'Минимум 30 символов…';
            area.value = state.draft[field.key] || '';
            wrap.appendChild(area);

            var meta = make('div', 'es-field__meta');
            var count = make('span', 'es-count', '0 / ' + MAX_LEN);
            count.setAttribute('data-essay-count', field.key);
            meta.appendChild(count);
            meta.appendChild(make('span', null, 'минимум ' + MIN_LEN + ' символов'));
            wrap.appendChild(meta);

            form.appendChild(wrap);
            inputs[field.key] = area;
            fields[field.key] = wrap;

            function update() {
                var n = area.value.length;
                count.textContent = n + ' / ' + MAX_LEN;
                count.classList.toggle('is-ok', n >= MIN_LEN);
                wrap.classList.remove('is-missing');
                state.draft[field.key] = area.value;
                saveDraft();
            }
            area.addEventListener('input', update);
            update();
        });

        var err = make('p', 'es-error');
        err.hidden = true;
        err.setAttribute('data-essay-error', '');
        form.appendChild(err);

        var submit = make('button', 'es-btn es-btn--primary', 'Отправить эссе');
        submit.type = 'submit';
        submit.setAttribute('data-essay-submit', '');
        form.appendChild(submit);

        var back = make('a', 'es-btn', 'Вернуться на портал');
        back.href = 'index.html';
        back.style.marginTop = '10px';
        box.appendChild(back);

        form.addEventListener('submit', function (event) {
            event.preventDefault();
            if (state.busy) return;

            var values = {};
            var firstInvalid = null;
            FIELDS.forEach(function (field) {
                var value = inputs[field.key].value.trim();
                values[field.key] = value;
                var ok = value.length >= MIN_LEN && value.length <= MAX_LEN;
                fields[field.key].classList.toggle('is-missing', !ok);
                if (!ok && !firstInvalid) firstInvalid = inputs[field.key];
            });

            if (firstInvalid) {
                showError(err, 'Заполните все четыре ответа: минимум ' + MIN_LEN + ' символов в каждом.');
                firstInvalid.focus();
                firstInvalid.scrollIntoView({ block: 'center', behavior: 'smooth' });
                return;
            }

            showError(err, null);
            state.busy = true;
            submit.disabled = true;
            submit.textContent = 'Отправляем…';

            rpc('submit_essay', {
                p_key: state.key,
                p_motive: values.motive,
                p_emotion: values.emotion,
                p_evaluation: values.evaluation,
                p_regulation: values.regulation
            }, 15000).then(function (words) {
                state.busy = false;
                try { localStorage.setItem(submittedKey(), '1'); } catch (e) { /* ignore */ }
                clearDraft();
                track('essay_submitted', { words: words });
                renderDone();
            }).catch(function (error) {
                state.busy = false;
                submit.disabled = false;
                submit.textContent = 'Отправить эссе';
                showError(err, 'Не удалось отправить: ' +
                    ((error && error.message) ? error.message : 'ошибка сети') +
                    '. Ответы остались на этой странице — попробуйте ещё раз.');
            });
        });

        app.appendChild(box);
    }

    // ---------- загрузка состояния ----------

    function loadState() {
        renderLoading();
        return rpc('essay_state', { p_key: state.key }, 10000).then(function (meta) {
            state.meta = meta || {};
            if (state.meta.essay_done || isLocallySubmitted()) {
                renderDone();
                return;
            }
            if (!state.meta.is_open) {
                renderWindow(state.meta);
                return;
            }
            renderForm();
        }).catch(function (error) {
            renderError(error);
        });
    }

    function boot() {
        var key = getSavedKey();
        if (!key) {
            renderNoKey();
            return;
        }
        state.key = key;
        loadDraft();
        loadState();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
