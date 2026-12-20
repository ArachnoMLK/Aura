// Fabrique l'interface anglaise (static/en/) à partir de static/*.js, static/index.html et du dictionnaire outils/lang/en.json.
// node --expose-internals outils/lang/traduire.js            -> écrit static/en/
// node --expose-internals outils/lang/traduire.js --manque   -> liste les textes français sans traduction
// Les textes sont remplacés dans le code lui-même : rien à traduire pendant l'utilisation, et les titres des sons ne sont jamais touchés.
'use strict';
const fs = require('fs'), path = require('path');
const acorn = require('internal/deps/acorn/acorn/dist/acorn');
const ROOT = path.join(__dirname, '..', '..'), ST = path.join(ROOT, 'static'), OUT = path.join(ST, 'en');
const DICO = path.join(__dirname, 'en.json');
const SRV = path.join(__dirname, 'serveur.json');      // messages venus du serveur et de l'appli Android
const dico = Object.assign(Object.create(null), fs.existsSync(DICO) ? JSON.parse(fs.readFileSync(DICO, 'utf8')) : {});
const seen = new Map();      // texte -> [où, sûr]
const A = '\uE000', B = '\uE001';      // encadrent le numéro d'un ${…} dans un texte
const HOLE = /\uE000(\d+)\uE001/g, ATTR = /((?:title|placeholder|aria-label|data-tip|alt|data-label)=")([^"]*)(")/g;
const letters = s => /[a-zà-ÿœ]/i.test(s.replace(HOLE, '').replace(/&\w+;/g, ''));

/** Traduit un morceau de texte pur (sans balise). Les ${…} y sont notés {0}, {1}… dans l'ordre. */
function seg(s, where, html) {
  const m = s.match(/^([\s·•—–…:(]*)([\s\S]*?)([\s·•—–:()]*)$/), core = m[2];
  if (!letters(core)) return s;
  const ids = []; const key = core.replace(HOLE, (_, n) => { ids.push(n); return `{${ids.length - 1}}`; }).replace(/\s+/g, ' ');
  if (!seen.has(key)) seen.set(key, { where, html });
  const t = dico[key];
  return t == null ? s : m[1] + t.replace(/\{(\d+)\}/g, (_, n) => A + ids[n] + B) + m[3];
}
/** Traduit un texte qui peut contenir du HTML : le texte entre les balises et quelques attributs. */
function text(s, where) {
  const html = /<[a-z/!]|>/i.test(s);
  if (!html) return seg(s, where, false);
  return s.replace(/(<[^<>]*(?:>|$))|([^<>]+)/g, (all, tag, txt) => tag ? tag.replace(ATTR, (_, a, v, z) => a + seg(v, where, true) + z) : seg(txt, where, true));
}
const DISPLAY = new Set(Object.keys(fs.existsSync(SRV) ? JSON.parse(fs.readFileSync(SRV, 'utf8')) : {}));
function kept(node) {
  if (Array.isArray(node)) return node.forEach(kept);
  if (!node || typeof node !== 'object') return;
  if (node.type === 'Literal' && typeof node.value === 'string') { if (letters(node.value)) { DISPLAY.add(node.value); seg(node.value, 'fr', true); } return; }
  for (const k in node) if (k !== 'loc') kept(node[k]);
}
function translate(src, where) {
  const ast = acorn.parse(src, { ecmaVersion: 2024, sourceType: 'script' });
  const done = (node, a, b) => {      // source de [a,b[ avec les textes de ses enfants traduits
    const kids = []; collect(node, kids); kids.sort((x, y) => x.start - y.start);
    let out = '', p = a;
    for (const k of kids) { if (k.start < p) continue; out += src.slice(p, k.start) + one(k); p = k.end; }
    return out + src.slice(p, b);
  };
  const collect = (node, kids, parent, prop) => {
    if (!node || typeof node.type !== 'string') return;
    if (parent && node.start >= 6 && src.slice(node.start - 6, node.start) === '/*fr*/') { kept(node); return; }      // texte gardé en français, traduit à l'affichage par tr()
    if (parent) {
      if (node.type === 'TemplateLiteral' && parent.type !== 'TaggedTemplateExpression') return void kids.push(node);
      if (node.type === 'Literal' && typeof node.value === 'string') {
        if (!(parent.type === 'Property' && prop === 'key') && !(parent.type === 'MemberExpression' && prop === 'property')) kids.push(node);
        return;
      }
    }
    for (const k in node) { const v = node[k]; if (Array.isArray(v)) v.forEach(x => collect(x, kids, node, k)); else if (v && typeof v === 'object' && k !== 'loc') collect(v, kids, node, k); }
  };
  const one = n => {
    const line = where + ':' + (src.slice(0, n.start).split('\n').length);
    if (n.type === 'Literal') { const t = text(n.value, line); return t === n.value ? src.slice(n.start, n.end) : JSON.stringify(t); }
    let s = ''; n.quasis.forEach((q, i) => { s += q.value.raw; if (i < n.expressions.length) s += A + i + B; });
    return '`' + text(s, line).replace(HOLE, (_, i) => { const e = n.expressions[i]; return '${' + done({ type: 'X', e }, e.start, e.end) + '}'; }) + '`';
  };
  return done(ast, 0, src.length);
}
const files = [...fs.readFileSync(path.join(ST, 'index.html'), 'utf8').matchAll(/\/static\/([\w.-]+\.js)"/g)].map(m => m[1]).filter((f, i, a) => a.indexOf(f) === i && f !== 'lang.js');
const out = {};
for (const f of files) out[f] = translate(fs.readFileSync(path.join(ST, f), 'utf8'), f);
const page = fs.readFileSync(path.join(ST, 'index.html'), 'utf8'), body = page.slice(page.indexOf('<!-- ============ SPLASH'), page.indexOf('<script src='));
const bodyEn = text(body.replace(/<!--[\s\S]*?-->/g, ''), 'index.html');
/** Mot sûrement technique : on ne le signale pas (nom d'icône, clé, adresse, CSS…). */
const tech = (k, i) => !i.html && (/^[a-z0-9_$.#:/\-\[\]{}=>()*,+|"'?&;@!%]+$/.test(k) || /^[A-Z]?[a-z]+([A-Z][a-z]+)+$/.test(k) || /^[.#\[][\w-]/.test(k) || /^(https?:|\/|data:|rgba?|hsl|var\(|application\/|translate|scale|cubic|linear)/.test(k));
if (process.argv.includes('--manque')) {
  const L = [...seen].filter(([k, i]) => dico[k] == null && !tech(k, i));
  console.log(process.argv.includes('--ou') ? L.map(([k, i]) => `${i.where}\t${k}`).join('\n') : L.map(([k]) => k).join('\n'));
  console.error(L.length + ' textes sans traduction');
} else {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f in out) { acorn.parse(out[f], { ecmaVersion: 2024, sourceType: 'script' }); fs.writeFileSync(path.join(OUT, f), out[f]); }
  fs.writeFileSync(path.join(OUT, 'index.html'), page.slice(0, page.indexOf('<!-- ============ SPLASH')).replace('<html lang="fr">', '<html lang="en">') + bodyEn + page.slice(page.indexOf('<script src=')).replace(/\/static\/([\w.-]+\.js)"/g, (a, f) => out[f] ? `/static/en/${f}"` : a).replace('<script src="/static/lang.js">', '<script src="/static/en/dico.js"></script>\n<script src="/static/lang.js">'));
  const srv = JSON.parse(fs.readFileSync(SRV, 'utf8')), d = {};
  for (const k of DISPLAY) if (srv[k] || dico[k]) d[k] = srv[k] || dico[k];
  fs.writeFileSync(path.join(OUT, 'dico.js'), 'window.AURA_DICO = ' + JSON.stringify(d) + ';\n');
  const old = Object.keys(dico).filter(k => !seen.has(k));
  console.log(`static/en : ${files.length} scripts + la page, ${Object.keys(dico).length} traductions${old.length ? `, ${old.length} inutilisées` : ''}`);
}
