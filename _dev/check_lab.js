// Проверка страниц уроков.  Запуск из корня курса:
//   node _dev/check_lab.js python/02-stroki-i-kollekcii.html algo/02-dva-ukazatelya-okno.html
//   node _dev/check_lab.js --all
// Проверяет: id урока есть в реестре и путь совпадает, есть 5 вкладок, id задач уникальны,
// задач достаточно, inline-скрипты компилируются, в <pre> нет неэкранированных тегов,
// номера и названия задач ACMP совпадают с настоящим списком acmp.ru.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'assets/registry.js'), 'utf8'), ctx);
const COURSE = ctx.window.COURSE;

const acmp = {};
for (const line of fs.readFileSync(path.join(__dirname, 'acmp-spisok.txt'), 'utf8').split('\n')) {
  const p = line.split(' | ');
  if (p.length > 2) acmp[+p[0]] = p[1].trim();
}

let files = process.argv.slice(2);
if (files[0] === '--all') files = COURSE.labs.map(l => l.file).filter(f => fs.existsSync(path.join(ROOT, f)));

let failed = 0;
for (const f of files) {
  const errs = [], warns = [];
  const full = path.join(ROOT, f);
  if (!fs.existsSync(full)) { console.log(`✗ ${f}: файла нет`); failed++; continue; }
  const html = fs.readFileSync(full, 'utf8');

  const idm = html.match(/Lab\.init\(\{\s*id:\s*'([^']+)'/);
  if (!idm) errs.push('нет Lab.init({ id: ... })');
  const lab = idm && COURSE.labs.find(l => l.id === idm[1]);
  if (idm && !lab) errs.push(`id ${idm[1]} нет в registry.js`);
  if (lab && lab.file !== f.replace(/\\/g, '/')) errs.push(`в реестре файл ${lab.file}, а проверяется ${f}`);

  for (const t of ['why', 'viz', 'theory', 'practice', 'project'])
    if (!new RegExp(`<section[^>]*data-tab="${t}"`).test(html)) errs.push(`нет вкладки data-tab="${t}"`);

  for (const s of ['../assets/registry.js', '../assets/lab.js', '../assets/course.css'])
    if (!html.includes(s)) errs.push(`не подключён ${s}`);

  const ids = [...html.matchAll(/class="task[^"]*"[^>]*data-id="([^"]+)"/g)].map(m => m[1]);
  const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
  if (dup.length) errs.push('повторяются data-id задач: ' + [...new Set(dup)].join(', '));
  if (ids.length < 8) warns.push(`мало задач с отметками: ${ids.length}`);
  if (!/data-review/.test(html)) warns.push('нет data-review (кнопки ревью) в проекте');

  const vizCount = (html.match(/Lab\.stepper\(|<canvas|<svg/g) || []).length;
  if (vizCount < 2) warns.push(`мало визуализаций (stepper/svg/canvas): ${vizCount}`);

  // inline-скрипты
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  scripts.forEach((code, i) => { try { new vm.Script(code); } catch (e) { errs.push(`скрипт #${i + 1}: ${e.message}`); } });

  // теги внутри <pre> (должны быть экранированы как &lt;)
  for (const m of html.matchAll(/<pre\b[^>]*>([\s\S]*?)<\/pre>/g)) {
    const inner = m[1];
    const bad = inner.match(/<(?!\/?(b|i|em|span|mark)\b)[a-zA-Z!\/][^>]*>/);
    if (bad) errs.push(`в <pre> неэкранированный тег ${bad[0].slice(0, 40)} — замени < на &lt;`);
  }

  // ACMP: «ACMP 33 · Два бандита» должно совпасть со списком
  for (const m of html.matchAll(/id_task=(\d+)"[^>]*>\s*ACMP\s+(\d+)\s*·\s*([^<]+)</g)) {
    const [_, linkId, shownId, title] = m;
    if (linkId !== shownId) errs.push(`ACMP: ссылка на ${linkId}, а подписано ${shownId}`);
    const real = acmp[+linkId];
    const norm = s => s.toLowerCase().replace(/ё/g, 'е').replace(/[—–-]/g, '-').replace(/\s+/g, ' ').trim();
    if (!real) errs.push(`ACMP ${linkId}: нет в списке задач`);
    else if (norm(real) !== norm(title)) errs.push(`ACMP ${linkId}: на сайте «${real}», а в уроке «${title.trim()}»`);
  }
  // LeetCode: ссылка должна быть вида https://leetcode.com/problems/<slug>/
  for (const m of html.matchAll(/href="(https?:\/\/leetcode\.com[^"]*)"/g))
    if (!/^https:\/\/leetcode\.com\/problems\/[a-z0-9-]+\/$/.test(m[1])) warns.push(`странная ссылка LeetCode: ${m[1]}`);

  if (errs.length) failed++;
  console.log(`${errs.length ? '✗' : '✓'} ${f}  (задач: ${ids.length}, визуализаций: ${vizCount})`);
  errs.forEach(e => console.log('    ОШИБКА: ' + e));
  warns.forEach(w => console.log('    внимание: ' + w));
}
process.exit(failed ? 1 : 0);
