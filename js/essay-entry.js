// Ссылка на эссе на главной: видна только при открытом окне и без отправленного эссе.
// Спрашивает essay_state под сохранённым анонимным ключом; ошибки сети не мешают странице.

(function () {
    'use strict';

    function boot() {
        var link = document.getElementById('essay-entry');
        if (!link) return;

        var key = null;
        try { key = localStorage.getItem('research_user_key'); } catch (e) { return; }
        if (!key) return;
        key = String(key).trim();

        try {
            if (localStorage.getItem('essay_submitted:' + key) === '1') return;
        } catch (e) { /* приватный режим */ }

        if (typeof supabaseClient === 'undefined' || !supabaseClient) return;

        supabaseClient.rpc('essay_state', { p_key: key }).then(function (res) {
            if (res.error || !res.data) return;
            if (res.data.is_open && !res.data.essay_done) {
                link.hidden = false;
            }
        }).catch(function () { /* окно узнаем в следующий раз */ });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
