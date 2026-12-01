/* ================================================================
   Backend Лаборатория — общий движок страниц
   Подключение на странице урока:
     <body data-root="../">
     <script src="../assets/registry.js"></script>
     <script src="../assets/lab.js"></script>
     ...разделы <section data-tab="why" data-title="Зачем">...
     <script>Lab.init({ id: 'py-01' })</script>
   API для визуализаций: Lab.stepper, Lab.cells, Lab.bars, Lab.$, Lab.h
   ================================================================ */
(function () {
  'use strict';

  // корень курса = папка над assets/ (работает и через file://)
  const ROOT = (document.currentScript && document.currentScript.src || '').replace(/assets\/lab\.js(\?.*)?$/, '');
  const KEY = 'bl:';

  // ---------- хранилище ----------
  // Рабочая копия — localStorage браузера. Если курс открыт через serve.py
  // («Запустить курс.bat»), источник правды — файл progress.json в папке курса:
  // он читается при открытии страницы и перезаписывается после каждого изменения.
  // На сервер уходят только изменения ({set, del}), а не весь снимок браузера:
  // пустой или устаревший браузер (очищенный, вторая вкладка) не может затереть файл.
  const API = ROOT + 'api/progress';
  let fileSync = false;     // true — прогресс пишется в progress.json
  let pushTimer = null;
  let pending = { set: {}, del: {} };

  function snapshot() {
    const o = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.startsWith(KEY)) o[k.slice(KEY.length)] = localStorage.getItem(k);
      }
    } catch (e) { /* хранилище недоступно */ }
    return o;
  }
  function pushNow(beacon) {
    clearTimeout(pushTimer); pushTimer = null;
    if (!fileSync) return;
    const batch = pending;
    if (!Object.keys(batch.set).length && !Object.keys(batch.del).length) return;
    pending = { set: {}, del: {} };
    const body = JSON.stringify({ set: batch.set, del: Object.keys(batch.del) });
    if (beacon && navigator.sendBeacon) { navigator.sendBeacon(API, new Blob([body], { type: 'application/json' })); return; }
    fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true })
      .then(r => { if (!r.ok) throw new Error(r.status); setSyncState(true); })
      .catch(() => {
        // не дошло — вернуть изменения в очередь (новые поверх старых) и показать красный значок
        for (const [k, v] of Object.entries(batch.set)) if (!(k in pending.set) && !(k in pending.del)) pending.set[k] = v;
        for (const k of Object.keys(batch.del)) if (!(k in pending.set)) pending.del[k] = 1;
        setSyncState(false);
      });
  }
  function queue(k, v) {
    if (!fileSync) return;
    if (v == null) { delete pending.set[k]; pending.del[k] = 1; }
    else { delete pending.del[k]; pending.set[k] = v; }
    clearTimeout(pushTimer);
    pushTimer = setTimeout(pushNow, 250);
  }
  // при уходе со страницы — дослать то, что ещё не ушло
  addEventListener('pagehide', () => pushNow(true));

  (function loadFromFile() {
    if (!/^https?:/.test(location.protocol)) return;
    try {
      const x = new XMLHttpRequest();
      x.open('GET', API, false);   // синхронно: прогресс должен быть на месте до отрисовки страницы
      x.send();
      if (x.status !== 200) return;
      const data = JSON.parse(x.responseText || '{}');
      fileSync = true;
      const local = snapshot();
      if (!Object.keys(data).length && Object.keys(local).length) {
        pending.set = local;       // файла ещё нет — переносим туда то, что было в браузере
        pushNow();
        return;
      }
      for (const k of Object.keys(local)) if (!(k in data)) localStorage.removeItem(KEY + k);
      for (const [k, v] of Object.entries(data)) localStorage.setItem(KEY + k, v);
    } catch (e) { fileSync = false; }
  })();

  // ---------- облако (Firebase) ----------
  // На сайте без serve.py (например, на Vercel) прогресс хранится в Firestore:
  // assets/cloud.js входит через Google и вызывает Lab.connectCloud. В облако уходят
  // только отметки задач (task:*) и их количество в уроке (total:*).
  let cloud = null;
  const cloudKey = k => k.startsWith('task:') || k.startsWith('total:');
  function connectCloud(c) { cloud = c; setSyncState(c.ok); }

  const store = {
    get(k) { try { return localStorage.getItem(KEY + k); } catch (e) { return null; } },
    set(k, v) {
      try { localStorage.setItem(KEY + k, v); } catch (e) { /* приватный режим */ }
      queue(k, String(v));
      if (cloud && cloudKey(k)) cloud.push(k, String(v));
    },
    del(k) {
      try { localStorage.removeItem(KEY + k); } catch (e) { /* */ }
      queue(k, null);
      if (cloud && cloudKey(k)) cloud.push(k, null);
    },
  };

  // значок в верхней панели: куда сейчас сохраняется прогресс
  let syncEl = null;
  function setSyncState(ok) {
    if (!syncEl) return;
    if (!fileSync && cloud && cloud.user) {
      syncEl.className = 'sync-pill ' + (ok ? 'ok' : 'bad');
      syncEl.textContent = ok ? 'В облаке' : 'Облако не отвечает';
      syncEl.title = ok
        ? 'Отметки сохраняются в аккаунте ' + cloud.user.email + ' и видны на любом устройстве.'
        : 'Не получилось сохранить в облако. Отметки остались в браузере и уйдут, когда связь вернётся.';
    } else if (fileSync && ok) {
      syncEl.className = 'sync-pill ok';
      syncEl.textContent = 'Прогресс в файле';
      syncEl.title = 'Отметки сохраняются в progress.json в папке курса и не пропадут после перезагрузки.';
    } else if (fileSync) {
      syncEl.className = 'sync-pill bad';
      syncEl.textContent = 'Не сохраняется';
      syncEl.title = 'Сервер курса не отвечает. Окно «Запустить курс» закрыто? Запусти его снова — отметки из браузера догонят файл.';
    } else {
      syncEl.className = 'sync-pill warn';
      syncEl.textContent = 'Только в браузере';
      syncEl.title = cloud
        ? 'Отметки живут только в этом браузере. Войди через Google, чтобы они сохранялись в облаке.'
        : 'Курс открыт без serve.py: отметки живут только в этом браузере. Открой курс через «Запустить курс.bat», чтобы они сохранялись в файл.';
    }
  }

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : document.createTextNode(kid));
    return el;
  }

  // ---------- тема ----------
  function applyTheme() {
    const t = store.get('theme');
    if (t) document.documentElement.setAttribute('data-theme', t);
  }
  applyTheme();
  function toggleTheme() {
    const cur = document.documentElement.getAttribute('data-theme') ||
      (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    store.set('theme', next);
  }

  // ---------- реестр ----------
  const C = window.COURSE || { tracks: [], labs: [] };
  const trackById = id => C.tracks.find(t => t.id === id) || { id, name: id, short: id };
  const labById = id => C.labs.find(l => l.id === id);
  function trackLabs(track) { return C.labs.filter(l => l.track === track); }
  // номер недели на полях, как в тетради: «нед. 09»
  const weekLabel = w => 'нед. ' + String(w).padStart(2, '0');

  // ---------- прогресс ----------
  function taskKey(lab, task) { return 'task:' + lab + ':' + task; }
  function labProgress(lab) {
    const total = +(store.get('total:' + lab) || 0);
    let done = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.startsWith(KEY + 'task:' + lab + ':') && localStorage.getItem(k) === '1') done++;
      }
    } catch (e) { /* */ }
    return { done: Math.min(done, total || done), total };
  }

  // ---------- верхняя панель ----------
  function topbar(active) {
    const nav = [
      ['index.html', 'Каталог', 'catalog'],
      ['roadmap.html', 'Маршрут до мая', 'roadmap'],
      ['guide.html', 'Как учиться', 'guide'],
    ];
    const bar = h('header', { class: 'topbar' },
      h('div', { class: 'topbar-in' },
        h('a', { class: 'brand', href: ROOT + 'index.html' }, h('span', { class: 'brand-mark' }, '>_'), 'Backend Лаборатория'),
        h('nav', { class: 'topnav' }, nav.map(([href, label, key]) =>
          h('a', { href: ROOT + href, class: key === active ? 'active' : '' }, label))),
        h('span', { class: 'spacer' }),
        h('span', { class: 'cloud-slot' }),
        (syncEl = h('span', { class: 'sync-pill' })),
        h('button', { class: 'icon-btn', title: 'Светлая / тёмная тема', onclick: toggleTheme,
          html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 17a5 5 0 0 0 0-10z"/></svg>Тема' }),
      ));
    document.body.prepend(bar);
    setSyncState(true);
  }

  // ---------- подсветка Python / bash ----------
  const PY_KW = new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case'.split(' '));
  const PY_BI = new Set('print input len range int str float bool list dict set tuple sorted reversed enumerate zip map filter sum min max abs any all open isinstance type super object self cls round divmod iter next hash id repr format chr ord bin hex pow'.split(' '));
  function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function highlightPy(src) {
    const re = /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|[rbfu]{0,2}"(?:\\.|[^"\\\n])*"|[rbfu]{0,2}'(?:\\.|[^'\\\n])*')|(@[\w.]+)|\b(\d[\d_]*\.?\d*(?:e[+-]?\d+)?)\b|\b([A-Za-z_]\w*)\b(\s*\()?/g;
    let out = '', last = 0, m;
    while ((m = re.exec(src))) {
      out += esc(src.slice(last, m.index));
      if (m[1]) out += '<span class="tok-com">' + esc(m[1]) + '</span>';
      else if (m[2]) out += '<span class="tok-str">' + esc(m[2]) + '</span>';
      else if (m[3]) out += '<span class="tok-dec">' + esc(m[3]) + '</span>';
      else if (m[4]) out += '<span class="tok-num">' + esc(m[4]) + '</span>';
      else if (m[5]) {
        const w = m[5];
        let cls = PY_KW.has(w) ? 'tok-kw' : PY_BI.has(w) ? 'tok-bi' : m[6] ? 'tok-fn' : '';
        out += (cls ? '<span class="' + cls + '">' + esc(w) + '</span>' : esc(w)) + (m[6] ? esc(m[6]) : '');
      }
      last = re.lastIndex;
    }
    return out + esc(src.slice(last));
  }
  function highlightSh(src) {
    return src.split('\n').map(line => {
      if (/^\s*#/.test(line)) return '<span class="tok-com">' + esc(line) + '</span>';
      return esc(line)
        .replace(/^(\s*)(\$ )?([\w./-]+)/, (_, sp, d, cmd) => sp + (d || '') + '<span class="tok-fn">' + cmd + '</span>')
        .replace(/(\s)(--?[\w-]+)/g, '$1<span class="tok-kw">$2</span>')
        .replace(/(&quot;.*?&quot;|"[^"]*"|'[^']*')/g, '<span class="tok-str">$1</span>');
    }).join('\n');
  }
  function dedent(s) {
    s = s.replace(/^\n+|\s+$/g, '');
    const lines = s.split('\n');
    const ind = Math.min(...lines.filter(l => l.trim()).map(l => l.match(/^ */)[0].length));
    return lines.map(l => l.slice(ind)).join('\n');
  }

  function enhanceCode(root) {
    $$('pre', root).forEach(pre => {
      if (pre.dataset.done) return;
      pre.dataset.done = '1';
      const lang = pre.dataset.lang || (pre.classList.contains('out') ? 'out' : 'py');
      const raw = dedent(pre.textContent);
      pre.dataset.raw = raw;
      if (lang === 'py') { pre.innerHTML = highlightPy(raw); if (!pre.dataset.label) pre.dataset.label = 'python'; }
      else if (lang === 'sh') { pre.innerHTML = highlightSh(raw); if (!pre.dataset.label) pre.dataset.label = 'терминал'; }
      else pre.textContent = raw;
      if (lang === 'out' || pre.hasAttribute('data-notools')) return;
      const tools = h('div', { class: 'code-tools' });
      tools.append(h('button', {
        onclick: e => copy(raw, e.currentTarget),
      }, 'Копировать'));
      if (lang === 'py' && pre.hasAttribute('data-run')) {
        const outEl = h('pre', { class: 'out run-out', 'data-label': 'вывод', hidden: '' });
        tools.append(h('button', {
          onclick: async e => {
            const btn = e.currentTarget;
            btn.disabled = true; btn.textContent = 'Запускаю…';
            outEl.hidden = false; outEl.classList.remove('err'); outEl.textContent = '…';
            const res = await runPython(raw, pre.dataset.stdin || '');
            outEl.textContent = res.out || '(ничего не напечатано)';
            outEl.classList.toggle('err', !!res.err);
            btn.disabled = false; btn.textContent = '▶ Запустить ещё раз';
          },
        }, '▶ Запустить'));
        pre.after(tools); tools.after(outEl);
      } else pre.after(tools);
    });

    // песочницы: <div class="sandbox" data-stdin="..."><textarea class="code-edit">код</textarea></div>
    $$('.sandbox', root).forEach(box => {
      if (box.dataset.done) return;
      box.dataset.done = '1';
      const ta = $('textarea', box);
      ta.value = dedent(ta.value);
      ta.spellcheck = false;
      ta.addEventListener('keydown', e => {
        if (e.key === 'Tab') {
          e.preventDefault();
          const s = ta.selectionStart;
          ta.value = ta.value.slice(0, s) + '    ' + ta.value.slice(ta.selectionEnd);
          ta.selectionStart = ta.selectionEnd = s + 4;
        }
      });
      const stdin = box.dataset.stdin != null ? h('textarea', { class: 'code-edit', style: 'min-height:60px', placeholder: 'Ввод (stdin) — то, что программа прочитает через input()' }) : null;
      if (stdin) stdin.value = box.dataset.stdin;
      const outEl = h('pre', { class: 'out run-out', 'data-label': 'вывод', hidden: '' });
      const orig = ta.value;
      const tools = h('div', { class: 'code-tools' },
        h('button', {
          onclick: async e => {
            const btn = e.currentTarget;
            btn.disabled = true; btn.textContent = 'Запускаю…';
            outEl.hidden = false; outEl.classList.remove('err'); outEl.textContent = '…';
            const res = await runPython(ta.value, stdin ? stdin.value : '');
            outEl.textContent = res.out || '(ничего не напечатано)';
            outEl.classList.toggle('err', !!res.err);
            btn.disabled = false; btn.textContent = '▶ Запустить';
          },
        }, '▶ Запустить'),
        h('button', { onclick: () => { ta.value = orig; outEl.hidden = true; } }, 'Сбросить'),
      );
      if (stdin) ta.after(stdin);
      (stdin || ta).after(tools);
      tools.after(outEl);
    });
  }

  function copy(text, btn) {
    const done = () => { if (!btn) return; const t = btn.textContent; btn.textContent = 'Скопировано'; btn.classList.add('copy-ok'); setTimeout(() => { btn.textContent = t; btn.classList.remove('copy-ok'); }, 1400); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
    function fallback() {
      const ta = h('textarea', { style: 'position:fixed;opacity:0' }); ta.value = text; document.body.append(ta);
      ta.select(); try { document.execCommand('copy'); done(); } catch (e) { /* */ } ta.remove();
    }
  }

  // ---------- Python в браузере (Pyodide, грузится только по кнопке) ----------
  let pyodidePromise = null;
  function loadPyodideOnce() {
    if (pyodidePromise) return pyodidePromise;
    pyodidePromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js';
      s.onload = () => window.loadPyodide().then(resolve, reject);
      s.onerror = () => reject(new Error('Не удалось загрузить Python (нужен интернет).'));
      document.head.append(s);
    });
    return pyodidePromise;
  }
  async function runPython(code, stdin) {
    let py;
    try { py = await loadPyodideOnce(); } catch (e) { pyodidePromise = null; return { out: String(e.message), err: true }; }
    let out = '';
    const lines = (stdin || '').split('\n');
    let li = 0;
    py.setStdout({ batched: s => { out += s + '\n'; } });
    py.setStderr({ batched: s => { out += s + '\n'; } });
    py.setStdin({ stdin: () => (li < lines.length ? lines[li++] : undefined) });
    try {
      await py.runPythonAsync(code);
      return { out };
    } catch (e) {
      const msg = String(e.message || e);
      const tail = msg.split('\n').filter(Boolean);
      const short = tail.slice(Math.max(0, tail.findIndex(l => l.includes('File "<exec>"')))).join('\n');
      return { out: out + short, err: true };
    }
  }

  // ---------- задачи с отметками ----------
  function setupTasks(labId) {
    const tasks = $$('.task[data-id]');
    store.set('total:' + labId, String(tasks.length));
    tasks.forEach(t => {
      const id = t.dataset.id;
      const cb = h('input', { type: 'checkbox', class: 'chk', title: 'Решил сам — отметить' });
      cb.checked = store.get(taskKey(labId, id)) === '1';
      t.classList.toggle('done', cb.checked);
      cb.addEventListener('change', () => {
        if (cb.checked) store.set(taskKey(labId, id), '1'); else store.del(taskKey(labId, id));
        t.classList.toggle('done', cb.checked);
        updateProgress(labId);
      });
      t.prepend(cb);
    });
    updateProgress(labId);
  }
  function updateProgress(labId) {
    const el = $('#lab-progress');
    if (!el) return;
    const all = $$('.task[data-id]').length;
    const done = $$('.task[data-id] .chk').filter(c => c.checked).length;
    $('i', el).style.width = (all ? (100 * done / all) : 0) + '%';
    $('span', el).textContent = all ? `Решено задач: ${done} из ${all}` : 'В этом уроке нет задач с отметками';
    $$('.tab-btn').forEach(b => {
      const panel = document.getElementById(b.getAttribute('aria-controls'));
      const n = $$('.task[data-id]', panel).length;
      const d = $$('.task[data-id] .chk', panel).filter(c => c.checked).length;
      const cnt = $('.cnt', b);
      if (cnt) cnt.textContent = n ? `${d}/${n}` : '';
    });
  }

  // ---------- вкладки ----------
  function setupTabs(labId) {
    const sections = $$('section[data-tab]');
    if (!sections.length) return;
    const bar = h('div', { class: 'tabs', role: 'tablist' });
    sections[0].before(bar);
    sections.forEach(sec => {
      sec.classList.add('tab-panel');
      sec.id = 'tab-' + sec.dataset.tab;
      sec.setAttribute('role', 'tabpanel');
      const btn = h('button', { class: 'tab-btn', role: 'tab', 'aria-controls': sec.id, 'aria-selected': 'false', onclick: () => show(sec.dataset.tab) },
        sec.dataset.title || sec.dataset.tab, h('span', { class: 'cnt' }));
      bar.append(btn);
    });
    function show(key, noScroll) {
      sections.forEach(s => s.classList.toggle('active', s.dataset.tab === key));
      $$('.tab-btn', bar).forEach(b => b.setAttribute('aria-selected', String(b.getAttribute('aria-controls') === 'tab-' + key)));
      store.set('tab:' + labId, key);
      if (location.hash !== '#' + key) history.replaceState(null, '', '#' + key);
      if (!noScroll && bar.getBoundingClientRect().top < 0) bar.scrollIntoView({ block: 'start' });
      document.dispatchEvent(new CustomEvent('lab:tab', { detail: key }));
    }
    const keys = sections.map(s => s.dataset.tab);
    // «#theory» — вкладка; «#theory:t7» — вкладка и элемент с id="t7" внутри неё
    function go(target, initial) {
      const [tab, id] = target.split(':');
      if (!keys.includes(tab)) return false;
      show(tab, initial);
      if (id) {
        const el = document.getElementById(id);
        // ждём два кадра, чтобы вкладка успела отрисоваться, и прокручиваем без анимации:
        // плавная прокрутка сбивается, пока на странице догружаются визуализации
        if (el) requestAnimationFrame(() => requestAnimationFrame(() => {
          el.scrollIntoView({ block: 'start' });
          el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600);
        }));
      }
      return true;
    }
    const saved = store.get('tab:' + labId);
    if (!go(location.hash.slice(1), true)) show(keys.includes(saved) ? saved : keys[0], true);
    // ссылки вида <a href="#practice"> или <a href="#theory:t7"> переключают вкладку
    document.addEventListener('click', e => {
      const a = e.target.closest('a[href^="#"]');
      if (a && go(a.getAttribute('href').slice(1))) e.preventDefault();
    });
    Lab.showTab = show;
    Lab.go = go;
  }

  // ---------- шапка урока и навигация ----------
  function labHead(lab) {
    const tr = trackById(lab.track);
    const head = h('div', { class: 'lab-head' },
      h('div', { class: 'crumbs' },
        h('a', { href: ROOT + 'index.html#' + tr.id }, tr.name),
        h('span', { class: 'sep' }, '/'),
        h('span', { class: 'pill ' + tr.id }, tr.short + ' ' + lab.n),
        lab.week ? h('span', null, '· ' + weekLabel(lab.week)) : null,
        lab.hours ? h('span', null, '· ≈ ' + lab.hours + ' ч') : null,
        lab.lecture ? h('span', null, '· лекции ' + lab.lecture) : null,
      ),
      h('h1', null, lab.title),
      lab.desc ? h('p', { class: 'lead' }, lab.desc) : null,
      h('div', { class: 'lab-progress', id: 'lab-progress' }, h('div', { class: 'bar' }, h('i')), h('span')),
    );
    return head;
  }
  function pager(lab) {
    const list = trackLabs(lab.track);
    const i = list.indexOf(lab);
    const prev = list[i - 1], next = list[i + 1];
    const tr = trackById(lab.track);
    return h('nav', { class: 'pager' },
      prev ? h('a', { href: ROOT + prev.file }, h('small', null, '← Предыдущая'), tr.short + ' ' + prev.n + '. ' + prev.title) : h('span'),
      next ? h('a', { class: 'next', href: ROOT + next.file }, h('small', null, 'Следующая →'), tr.short + ' ' + next.n + '. ' + next.title) : h('span'),
    );
  }

  // ---------- кнопка «Попросить ревью» ----------
  function setupReview(lab) {
    $$('[data-review]').forEach(el => {
      const what = el.dataset.review || lab.title;
      const prompt =
`Ты мой ментор по бэкенду. Я прохожу урок «${lab.title}» (${trackById(lab.track).short} ${lab.n}).
Вот моё решение задачи «${what}». НЕ переписывай его за меня и не давай готовый код.
1. Найди ошибки и места, где код упадёт (крайние случаи).
2. Скажи, что сделано не «по-питоновски», и подскажи, в какую сторону думать.
3. Оцени сложность по времени и памяти.
4. Задай мне 2–3 вопроса по моему коду, как на защите диплома.

\`\`\`python
# вставь сюда свой код
\`\`\``;
      el.append(h('button', { class: 'btn', onclick: e => copy(prompt, e.currentTarget) }, 'Скопировать запрос на ревью для ИИ'));
    });
  }

  // ---------- пошаговый проигрыватель для визуализаций ----------
  /* Lab.stepper(container, steps, opts)
     steps: [{ render(stage) | html: '...', note: 'текст' }]
     opts: { title, sub, interval: 1100, onReset } */
  function stepper(container, steps, opts) {
    opts = opts || {};
    if (typeof container === 'string') container = $(container);
    container.classList.add('viz');
    container.innerHTML = '';
    if (opts.title) container.append(h('div', { class: 'viz-title' }, opts.title));
    if (opts.sub) container.append(h('div', { class: 'viz-sub', html: opts.sub }));
    const stage = h('div', { class: 'viz-stage' });
    const note = h('div', { class: 'viz-note' });
    const prev = h('button', { class: 'btn' }, '← Назад');
    const play = h('button', { class: 'btn primary' }, '▶ Играть');
    const next = h('button', { class: 'btn' }, 'Вперёд →');
    const reset = h('button', { class: 'btn' }, '↺ Сначала');
    const count = h('span', { class: 'step-count' });
    container.append(stage, note, h('div', { class: 'viz-ctrl' }, prev, play, next, reset, count));
    let i = 0, timer = null;
    function draw() {
      const s = steps[i];
      if (s.render) { stage.innerHTML = ''; s.render(stage); } else stage.innerHTML = s.html || '';
      note.innerHTML = s.note || '';
      count.textContent = (i + 1) + ' / ' + steps.length;
      prev.disabled = i === 0; next.disabled = i === steps.length - 1;
    }
    function stop() { clearInterval(timer); timer = null; play.textContent = '▶ Играть'; }
    prev.onclick = () => { stop(); if (i > 0) { i--; draw(); } };
    next.onclick = () => { stop(); if (i < steps.length - 1) { i++; draw(); } };
    reset.onclick = () => { stop(); i = 0; draw(); };
    play.onclick = () => {
      if (timer) return stop();
      if (i === steps.length - 1) i = 0, draw();
      play.textContent = '❚❚ Пауза';
      timer = setInterval(() => { if (i < steps.length - 1) { i++; draw(); } else stop(); }, opts.interval || 1100);
    };
    draw();
    return { go(n) { stop(); i = Math.max(0, Math.min(steps.length - 1, n)); draw(); }, get index() { return i; } };
  }

  /* Lab.cells([5,3,8], { 0:'hl', 2:'ok' }, { index: true, labels: {1:'mid'} }) → HTML-строка */
  function cells(arr, marks, o) {
    marks = marks || {}; o = o || {};
    return '<div class="cells">' + arr.map((v, i) =>
      `<div class="cell ${marks[i] || ''}">${esc(String(v))}${o.index !== false ? `<small>${o.labels && o.labels[i] != null ? o.labels[i] : i}</small>` : ''}</div>`).join('') + '</div>';
  }
  /* Lab.bars([5,3,8], { 1:'hl' }) → HTML-строка со столбиками */
  function bars(arr, marks) {
    marks = marks || {};
    const mx = Math.max(...arr, 1);
    return '<div class="bars">' + arr.map((v, i) =>
      `<div class="${marks[i] || ''}" style="height:${Math.max(6, 160 * v / mx)}px"><span>${v}</span></div>`).join('') + '</div>';
  }

  // оглавление вкладки «Теория»: строится из заголовков h2 с id
  function theoryToc() {
    const panel = $('section[data-tab="theory"]');
    if (!panel) return;
    const heads = $$('h2[id]', panel);
    if (heads.length < 4) return;
    const toc = h('details', { class: 'toc card', open: '' },
      h('summary', null, 'Содержание теории · ' + heads.length + ' разделов'),
      h('ol', null, heads.map(hd => h('li', null,
        h('a', { href: '#theory:' + hd.id }, hd.textContent.replace(/^\s*[A-ZА-Я]?\d+[.)]\s*/, '').trim())))));
    toc.querySelector('ol').style.counterReset = 'none';
    // номер берём из самого заголовка («7. Строки…» → 7), чтобы совпадал с текстом ссылок в задачах
    $$('li', toc).forEach((li, i) => {
      const m = heads[i].textContent.match(/^\s*([A-ZА-Я]?\d+)[.)]/);
      li.dataset.n = m ? m[1] : '';
    });
    panel.prepend(toc);
  }

  // широкие таблицы прокручиваются сами, а не растягивают страницу на телефоне
  function wrapTables(root) {
    $$('table', root).forEach(t => {
      if (t.parentElement.classList.contains('table-wrap')) return;
      const w = h('div', { class: 'table-wrap' });
      t.before(w); w.append(t);
    });
  }

  // ---------- инициализация страницы урока ----------
  function init(opts) {
    const lab = labById(opts.id) || { id: opts.id, track: 'py', n: '?', title: document.title };
    document.title = lab.title + ' — Backend Лаборатория';
    topbar('lab');
    const main = $('main') || document.body;
    main.classList.add('wrap');
    main.prepend(labHead(lab));
    theoryToc();
    setupTabs(lab.id);
    wrapTables(main);
    enhanceCode(document);
    setupTasks(lab.id);
    setupReview(lab);
    main.append(pager(lab));
  }

  // ---------- каталог ----------
  function catalog(container) {
    C.tracks.forEach(tr => {
      const labs = trackLabs(tr.id);
      const sec = h('section', { class: 'track', id: tr.id },
        h('div', { class: 'track-head' },
          h('h2', null, h('span', { class: 'dot ' + tr.id }), tr.name),
          h('span', { class: 'muted' }, labs.length + ' уроков · ' + tr.when)),
        h('p', { class: 'muted' }, tr.desc),
        h('div', { class: 'grid' }, labs.map(l => {
          const ready = l.status !== 'soon';
          const p = labProgress(l.id);
          const pct = p.total ? Math.round(100 * p.done / p.total) : 0;
          return h(ready ? 'a' : 'div', { class: 'lab-card ' + tr.id + (ready ? '' : ' soon'), href: ready ? ROOT + l.file : null },
            h('span', { class: 'num' }, h('span', { class: 'dot ' + tr.id }), tr.short + ' ' + l.n + (l.week ? ' · ' + weekLabel(l.week) : '')),
            h('span', { class: 't' }, l.title),
            h('span', { class: 'd' }, l.desc),
            h('span', { class: 'foot' },
              ready ? h('span', { class: 'bar' }, h('i', { style: 'width:' + pct + '%' })) : h('span', null, 'Скоро'),
              ready && p.total ? h('span', null, p.done + '/' + p.total) : null));
        })));
      container.append(sec);
    });
  }

  // на сайте (не через serve.py и не с диска) подключаем облако
  if (/^https?:/.test(location.protocol) && !fileSync) {
    const s = document.createElement('script');
    s.type = 'module';
    s.src = ROOT + 'assets/cloud.js';
    document.head.append(s);
  }

  window.Lab = { init, topbar, catalog, weekLabel, connectCloud, setSyncState, stepper, cells, bars, enhanceCode, runPython, copy, $, $$, h, store, esc, highlightPy };
})();
