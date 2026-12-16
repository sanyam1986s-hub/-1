/* Bobo Hub test suite — run: node tests/run-tests.js [path-to-cloned-apps]
 * Unit tests for js/version-core.js + catalogue/consistency checks
 * + integration against real app files when a folder of cloned repos is given. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const V = require(path.join(ROOT, 'js/version-core.js'));
let pass = 0, fail = 0;
function t(name, cond, info) { if (cond) pass++; else { fail++; console.log('FAIL', name, info === undefined ? '' : JSON.stringify(info)); } }
const rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

/* ---- 1. version-core unit tests ---- */
t('parse v2.13.4', JSON.stringify(V.parseVersion('v2.13.4')) === '[2,13,4]');
t('parse 5.9', JSON.stringify(V.parseVersion('5.9')) === '[5,9]');
t('parse junk', V.parseVersion('abc') === null);
t('cmp 2.13.5>2.13.4', V.compareVersions('2.13.5', '2.13.4') === 1);
t('cmp 2.10>2.9.12', V.compareVersions('2.10', '2.9.12') === 1);
t('cmp 5.9=5.9.0', V.compareVersions('5.9', '5.9.0') === 0);
t('cmp 1.0<1.0.1', V.compareVersions('1.0', '1.0.1') === -1);
t('cmp null', V.compareVersions('x', '1') === null);
t('html meta', V.versionFromHtml('<meta name="app-version" content="3.4.5">') === '3.4.5');
t('html meta reversed attrs', V.versionFromHtml('<meta content="3.4.6" name="app-version">') === '3.4.6');
t('html title', V.versionFromHtml('<title>Anchor v2.13.4 — x</title>') === '2.13.4');
t('html regex wins', V.versionFromHtml('<title>A v1.0</title> AI Structure 3D Builder v5.9', 'AI Structure 3D Builder v(\\d+(?:\\.\\d+)+)') === '5.9');
t('html bad regex falls back', V.versionFromHtml('<title>A v1.2</title>', '([') === '1.2');
t('html none', V.versionFromHtml('<title>SA2D</title>') === null);
t('manifest', V.versionFromManifest('{"version":"2.13.4"}', 'version') === '2.13.4');
t('manifest bad json', V.versionFromManifest('{', 'version') === null);
t('fingerprint stable', V.fingerprint('abc') === V.fingerprint('abc') && V.fingerprint('abc') !== V.fingerprint('abd'));
t('fingerprint 8 hex', /^[0-9a-f]{8}$/.test(V.fingerprint('สวัสดี')));
t('diff first', V.diffState(null, { version: '1.0', hash: 'a' }).kind === 'first');
t('diff newer version', V.diffState({ version: '2.13.4', hash: 'a' }, { version: '2.13.5', hash: 'b' }).isNew === true);
t('diff same version', V.diffState({ version: '2.13.4', hash: 'a' }, { version: '2.13.4', hash: 'b' }).isNew === false);
t('diff rollback not new', V.diffState({ version: '2.13.4' }, { version: '2.13.3' }).isNew === false);
t('diff content change', V.diffState({ version: null, hash: 'a' }, { version: null, hash: 'b' }).kind === 'content');
t('diff content same', V.diffState({ version: null, hash: 'a' }, { version: null, hash: 'a' }).isNew === false);
t('diff now empty', V.diffState({ hash: 'a' }, {}).isNew === false);
t('thaiDate', V.thaiDate('Tue, 16 Dec 2026 05:18:46 GMT') === '16 ธ.ค. 2569');
t('thaiDate bad', V.thaiDate('nope') === '');
const as = V.assetsFromHtml('<script src="acad.js"></script><script src="https://cdnjs.cloudflare.com/x.js"></script><img src="${p.url}"><link href="https://evil.example/x.css" rel="stylesheet"><script src="/abs.js"></script><link rel="manifest" href="manifest.json">');
t('assets local', JSON.stringify(as.local) === '["acad.js","manifest.json"]', as);
t('assets cdn allow-list', JSON.stringify(as.cdn) === '["https://cdnjs.cloudflare.com/x.js"]', as);

/* ---- 2. catalogue ---- */
const cat = JSON.parse(rd('apps.json'));
const ids = new Set(), catIds = new Set(cat.categories.map(c => c.id));
for (const a of cat.apps) {
  t('unique id ' + a.id, !ids.has(a.id)); ids.add(a.id);
  t('category ' + a.id, catIds.has(a.category));
  t('icon exists ' + a.id, fs.existsSync(path.join(ROOT, a.icon)));
  t('accent ' + a.id, Array.isArray(a.accent) && a.accent.length === 2 && a.accent.every(c => /^#[0-9a-f]{6}$/i.test(c)));
  t('desc ' + a.id, a.desc && a.desc.length > 20);
  if (a.status === 'live') {
    if (a.offline && a.offline.mode === 'hub') {
      t('hosted url ' + a.id, a.url === 'apps/' + a.id + '/' && a.folder === 'apps/' + a.id);
      t('hosted file ' + a.id, fs.existsSync(path.join(ROOT, a.url, 'index.html')));
    } else t('url ' + a.id, /^\.\.\/[A-Za-z0-9._-]+\/$/.test(a.url) && a.url === '../' + a.folder + '/');
    t('tips ' + a.id, Array.isArray(a.tips) && a.tips.length >= 3);
    t('offline ' + a.id, a.offline && ['own-sw', 'proxy', 'hub'].includes(a.offline.mode));
    t('version src ' + a.id, a.version && ['manifest', 'regex', 'fingerprint'].includes(a.version.type) && a.version.url.startsWith(a.url));
    if (a.version.type === 'regex') t('regex compiles ' + a.id, (() => { try { new RegExp(a.version.pattern); return true; } catch (e) { return false; } })());
  } else t('non-live has no url ' + a.id, !a.url);
}
t('at least 4 live apps', cat.apps.filter(a => a.status === 'live').length >= 4);

/* ---- 3. version numbers agree everywhere ---- */
const ver = JSON.parse(rd('version.json')).version;
t('manifest version', JSON.parse(rd('manifest.webmanifest')).version === ver);
t('hub.js version', rd('js/hub.js').includes("HUB_VERSION = '" + ver + "'"));
t('sw.js version', rd('sw.js').includes("HUB_VERSION = '" + ver + "'"));
for (const f of ['index.html', 'help.html']) {
  const h = rd(f);
  t(f + ' meta version', V.versionFromHtml(h) === ver, V.versionFromHtml(h));
  t(f + ' asset cache-bust', !/\?v=(?!\d)/.test(h) && (h.match(/\?v=([\d.]+)/g) || []).every(x => x === '?v=' + ver));
}
t('changelog has version', rd('CHANGELOG.md').includes('v' + ver));
t('help changelog has version', rd('help.html').includes('<h3>v' + ver));

/* ---- 4. files the service worker precaches all exist ---- */
const sw = rd('sw.js');
const shell = vm.runInNewContext('(' + sw.match(/const SHELL_FILES = (\[[\s\S]*?\]);/)[1].replace(/HUB_VERSION/g, JSON.stringify(ver)) + ')');
for (const f of shell) { const p = f.split('?')[0]; t('shell file ' + f, p === './' || fs.existsSync(path.join(ROOT, p))); }
for (const a of cat.apps) t('sw precaches icon ' + a.icon, shell.includes(a.icon));

/* ---- 5. scripts parse; DOM ids used by hub.js exist ---- */
for (const f of ['js/hub.js', 'js/fx.js', 'js/version-core.js', 'sw.js']) {
  try { new vm.Script(rd(f), { filename: f }); t('syntax ' + f, true); } catch (e) { t('syntax ' + f, false, e.message); }
}
const html = rd('index.html');
const used = [...new Set([...rd('js/hub.js').matchAll(/\$\('#([A-Za-z]+)/g)].map(m => m[1]))];
for (const id of used) t('index has #' + id, html.includes('id="' + id + '"') || rd('js/hub.js').includes('id="' + id + '"'));
for (const f of ['icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-64.png']) {
  const b = fs.readFileSync(path.join(ROOT, f)); t('png ' + f, b.slice(1, 4).toString() === 'PNG');
}
for (const f of fs.readdirSync(path.join(ROOT, 'icons/apps'))) t('svg ok ' + f, /^<svg[\s\S]*<\/svg>\s*$/.test(fs.readFileSync(path.join(ROOT, 'icons/apps', f), 'utf8')));

/* ---- 5b. v1.1.0 design layer + per-device usage/ratings/comments ---- */
const css = rd('css/hub.css'), fx = rd('js/fx.js'), hubjs = rd('js/hub.js');
t('index loads fx.js after hub.js', html.indexOf('js/fx.js') > html.indexOf('js/hub.js'));
t('sw precaches fx.js', shell.some(f => f.startsWith('js/fx.js')));
t('sticky header + chip bar', /\.top\{[^}]*position:sticky/.test(css.replace(/\s+/g, '')) && /\.chipbar\{[^}]*position:sticky/.test(css.replace(/\s+/g, '')));
t('smooth scroll with header offset', /scroll-behavior:\s*smooth/.test(css) && /scroll-padding-top/.test(css));
t('reduced-motion fallback', /prefers-reduced-motion:\s*reduce[\s\S]*scroll-behavior:\s*auto/.test(css) && fx.includes('prefers-reduced-motion'));
t('scroll-driven progress uses @supports', /@supports\s*\(animation-timeline:\s*scroll\(/.test(css));
t('count-up clamps progress (no negative numbers)', /Math\.max\(0,\s*Math\.min\(1/.test(fx));
t('drive cards carry driveLatest {file,date}', cat.apps.filter(a => a.status === 'drive').every(a => a.driveLatest && a.driveLatest.file && !isNaN(new Date(a.driveLatest.date))));
t('hub renders Drive-latest line for cards not on the web', /ไฟล์ล่าสุดใน Drive/.test(hubjs) && /driveLatest/.test(hubjs));
t('header re-measured on resize/transition (chip bar hugs header)', /ResizeObserver\(measure\)/.test(fx) && /transitionend', measure/.test(fx));
t('fx exposes afterRender', fx.includes('BoboFx') && hubjs.includes("bobo:rendered"));
for (const k of ['usage', 'rating', 'notes']) t('state default ' + k, new RegExp(k + ':\\s*\\{\\}').test(hubjs));
t('comments are escaped', /esc\(n\.text\)/.test(hubjs));
t('comment length capped', /MAX_NOTE\s*=\s*\d+/.test(hubjs));
t('usage log keeps 60 days', /keys\.length\s*>\s*60/.test(hubjs));
t('no remote calls for stats/comments', !/fetch\([^)]*(firebase|supabase|workers\.dev|api\.)/i.test(hubjs + fx));
for (const id of ['sheet', 'statsDlg', 'toTop', 'tip', 'btnStats']) t('index has #' + id + ' (v1.1.0)', html.includes('id="' + id + '"'));
/* ---- 5c. hosted apps (apps/<id>/): real version, no secrets, no personal data ---- */
const SECRET_RX = /(sk-ant-[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{30,}|github_pat_|xox[bpa]-|AKIA[0-9A-Z]{16}|Bearer [A-Za-z0-9._-]{20,})/;
const PERSON_RX = /(นาย|นางสาว)\s?[ก-๙]{2,}\s+[ก-๙]{2,}|(?<![\d.])0[689]\d[- ]?\d{3}[- ]?\d{4}(?![\d])|[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z.]{2,}/;
for (const a of cat.apps.filter(x => x.status === 'live' && x.offline.mode === 'hub')) {
  const txt = fs.readFileSync(path.join(ROOT, a.url, 'index.html'), 'utf8').replace(/data:[a-z/+.-]+;base64,[A-Za-z0-9+/=]+/g, '');
  t('hosted no secrets ' + a.id, !SECRET_RX.test(txt), (txt.match(SECRET_RX) || [])[0]);
  t('hosted no personal data ' + a.id, !PERSON_RX.test(txt), (txt.match(PERSON_RX) || [])[0]);
  t('hosted version src points at copy ' + a.id, a.version.url === a.url + 'index.html');
  let v = a.version.type === 'regex' ? V.versionFromHtml(txt, a.version.pattern) : null;
  if (a.version.type === 'regex') t('hosted version ' + a.id + ' = ' + a.knownVersion, v === a.knownVersion, v);
  else t('hosted fingerprint ' + a.id, /^[0-9a-f]{8}$/.test(V.fingerprint(txt)));
  t('hosted has viewport ' + a.id, /name="viewport"/.test(txt));
}
/* v1.3.0: scan every .html/.js file of each hosted app (not only index.html), and check offline.files exist */
for (const a of cat.apps.filter(x => x.status === 'live' && x.offline.mode === 'hub')) {
  const dir = path.join(ROOT, a.url);
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  for (const f of walk(dir).filter(f => /\.(html|js|mjs)$/i.test(f))) {
    const txt = fs.readFileSync(f, 'utf8').replace(/data:[a-z/+.-]+;base64,[A-Za-z0-9+/=]+/g, '');
    const rel = path.relative(ROOT, f);
    t('hosted file no secrets ' + rel, !SECRET_RX.test(txt), (txt.match(SECRET_RX) || [])[0]);
    t('hosted file no personal data ' + rel, !PERSON_RX.test(txt), (txt.match(PERSON_RX) || [])[0]);
  }
  for (const f of (a.offline.files || [])) t('offline file exists ' + a.id + ' ' + f, !f.includes('..') && fs.existsSync(path.join(dir, f)));
}
t('rcslender + sdweb hosted (v1.3.0)', ['rcslender', 'sdweb'].every(id => cat.apps.some(a => a.id === id && a.status === 'live' && a.offline.mode === 'hub')));
t('sdweb lists its Blazor engine for offline save', (cat.apps.find(a => a.id === 'sdweb').offline.files || []).some(f => /_framework\/dotnet\.js$/.test(f)));
const swTxt = rd('sw.js');
t('sw saves offline.files for hosted apps (v1.3.0)', /hubExtraFiles\(/.test(swTxt) && /offline\.files/.test(swTxt));
t('sw hosted route', /startsWith\(HOSTED\)\) \{ e\.respondWith\(handleHosted/.test(swTxt));
t('sw hosted no timeout (always newest online)', !/handleHosted[\s\S]*?timeout\(/.test(swTxt.slice(swTxt.indexOf('async function handleHosted'), swTxt.indexOf("self.addEventListener('fetch'"))));

/* ---- 6. integration with the real apps (optional: node tests/run-tests.js <clones-dir>) ---- */
const clones = process.argv[2];
if (clones && fs.existsSync(clones)) {
  const src = a => path.join(clones, 'r_' + a.folder, a.version.url.replace(a.url, ''));
  for (const a of cat.apps.filter(x => x.status === 'live' && x.offline.mode !== 'hub')) {
    const file = src(a);
    if (!fs.existsSync(file)) { t('real file ' + a.id, false, file); continue; }
    const txt = fs.readFileSync(file, 'utf8');
    let v = null;
    if (a.version.type === 'manifest') v = V.versionFromManifest(txt, a.version.field);
    else v = V.versionFromHtml(txt, a.version.type === 'regex' ? a.version.pattern : null);
    if (a.knownVersion) t('real version ' + a.id + ' = ' + a.knownVersion, v === a.knownVersion, v);
    else t('real fingerprint ' + a.id, /^[0-9a-f]{8}$/.test(V.fingerprint(txt)));
    if (a.offline.mode === 'proxy') {
      const assets = V.assetsFromHtml(fs.readFileSync(path.join(clones, 'r_' + a.folder, 'index.html'), 'utf8'));
      t('real assets parse ' + a.id, Array.isArray(assets.local) && Array.isArray(assets.cdn), assets);
      for (const l of assets.local) { if (!fs.existsSync(path.join(clones, 'r_' + a.folder, l))) console.log('WARN ' + a.id + ' อ้างไฟล์ที่ไม่มีในเว็บ: ' + l + ' (หน้ารวมข้ามไฟล์นี้ได้ ไม่กระทบการใช้งาน)'); }
    }
  }
}
console.log(`\nBobo Hub tests: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
