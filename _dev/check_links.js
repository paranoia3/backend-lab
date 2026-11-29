// Проверка ссылок вида href="#theory:t7" и href="../python/01-...html#theory:t7" во всех уроках.
// Запуск из корня курса: node _dev/check_links.js
// Ошибка — если файла нет, вкладки нет или элемента с таким id нет.
// Внимание — если в тексте ссылки «раздел N», а у целевого заголовка другой номер.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const files = ['python', 'algo', 'backend'].flatMap(d =>
  fs.readdirSync(path.join(ROOT, d)).filter(f => f.endsWith('.html')).map(f => d + '/' + f));

const cache = {};
function load(rel) {
  if (cache[rel] !== undefined) return cache[rel];
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) return (cache[rel] = null);
  const html = fs.readFileSync(full, 'utf8');
  const tabs = new Set([...html.matchAll(/<section[^>]*data-tab="([^"]+)"/g)].map(m => m[1]));
  const ids = {};
  for (const m of html.matchAll(/<[a-z][a-z0-9]*\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const after = html.slice(m.index + m[0].length, m.index + m[0].length + 160);
    ids[m[1]] = after.replace(/<[^>]+>/g, '').trim();
  }
  return (cache[rel] = { tabs, ids });
}

let errors = 0, warns = 0, total = 0;
for (const f of files) {
  const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
  for (const m of html.matchAll(/<a\b[^>]*href="([^"]*#[a-z]+(?::[^"]+)?)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const [, href, text] = m;
    const [file, hash] = href.split('#');
    if (!hash || !/^(why|viz|theory|practice|project)(:|$)/.test(hash)) continue;
    total++;
    const target = file ? path.posix.normalize(path.posix.join(path.posix.dirname(f), file)) : f;
    const info = load(target);
    const [tab, id] = hash.split(':');
    if (!info) { console.log(`✗ ${f}: файл не найден ${href}`); errors++; continue; }
    if (!info.tabs.has(tab)) { console.log(`✗ ${f}: нет вкладки ${tab} в ${target}`); errors++; continue; }
    if (id && !(id in info.ids)) { console.log(`✗ ${f}: нет id="${id}" в ${target}  (${href})`); errors++; continue; }
    const want = (text.replace(/<[^>]+>/g, '').match(/раздел\s+([A-ZА-Я]?\d+)/i) || [])[1];
    const got = id ? (info.ids[id].match(/^([A-ZА-Я]?\d+)[.\s]/) || [])[1] : null;
    if (want && got && want !== got) { console.log(`! ${f}: «${text.replace(/<[^>]+>/g, '').trim()}» → ${target}#${id} это «${info.ids[id].slice(0, 40)}»`); warns++; }
  }
}
console.log(`\nссылок проверено: ${total}, ошибок: ${errors}, расхождений номера: ${warns}`);
process.exit(errors ? 1 : 0);
