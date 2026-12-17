/* ==========================================================================
 * Bobo Hub — sw.js (service worker)
 *  - Hub shell: precached; pages/JSON network-first, assets stale-while-revalidate
 *  - run/<folder>/... : the hub's own offline copy of an app that has no
 *    service worker of its own (network-first, saved copy when offline)
 *  - apps/<id>/... : apps hosted inside the hub (v1.1.0+). Always fetched fresh
 *    from the network (no timeout -> never an old page while online); the
 *    copy saved on every open is used only when there is no internet.
 *  - CDN libraries/fonts used by the apps: stale-while-revalidate
 *  Bump HUB_VERSION with every release (also in js/hub.js, index.html, version.json, manifest).
 * ========================================================================== */
const HUB_VERSION = '1.3.8';
const SHELL = 'bobo-hub-shell-v' + HUB_VERSION;
const APPS_CACHE = 'bobo-hub-apps';   // kept across hub versions (offline copies)
const CDN_CACHE = 'bobo-hub-cdn';
importScripts('js/version-core.js?v=' + HUB_VERSION);
const V = self.BoboVersion;

const SHELL_FILES = [
  './', 'index.html', 'help.html', 'apps.json', 'version.json', 'manifest.webmanifest',
  'css/hub.css?v=' + HUB_VERSION, 'js/hub.js?v=' + HUB_VERSION, 'js/version-core.js?v=' + HUB_VERSION, 'js/fx.js?v=' + HUB_VERSION,
  'icons/logo.svg', 'icons/mascot.svg', 'icons/favicon-64.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'icons/apps/anchor.svg', 'icons/apps/sa2d.svg', 'icons/apps/ai3d.svg', 'icons/apps/plan2boq.svg', 'icons/apps/rcdc.svg',
  'icons/apps/office.svg', 'icons/apps/warehouse.svg', 'icons/apps/detailing.svg', 'icons/apps/bolt.svg', 'icons/apps/steel.svg', 'icons/apps/permit.svg', 'icons/apps/site.svg', 'icons/apps/rcslender.svg', 'icons/apps/sdweb.svg'
];
const BASE = new URL('./', self.location).href;        // e.g. https://sanyam1986s-hub.github.io/-1/
const RUN = BASE + 'run/';
const HOSTED = BASE + 'apps/';   // apps hosted inside the hub (offline mode "hub")

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => Promise.all(SHELL_FILES.map(f =>
    c.add(new Request(f, { cache: 'reload' })).catch(() => null)))));
  // first install activates at once; later versions wait until the user presses "โหลดใหม่"
  if (!self.registration.active) self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('bobo-hub-shell-') && k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

/* ---------- helpers ---------- */
function timeout(ms) { return new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms)); }
async function networkFirst(req, cacheName, ms) {
  const cache = await caches.open(cacheName);
  try {
    const res = await Promise.race([fetch(req, { cache: 'no-cache' }), timeout(ms || 5000)]);
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  } catch (e) {
    const hit = await cache.match(req, { ignoreSearch: false }) || await caches.match(req);
    if (hit) return hit;
    if (req.mode === 'navigate') return (await caches.match(BASE + 'index.html')) || Response.error();
    throw e;
  }
}
async function staleWhileRevalidate(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  const net = fetch(req).then(res => { if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone()); return res; }).catch(() => null);
  return hit || (await net) || Response.error();
}
async function proxiedFolders() {
  try {
    const r = await caches.match(BASE + 'apps.json') || await fetch(BASE + 'apps.json');
    const d = await r.clone().json();
    return d.apps.filter(a => a.status === 'live' && a.offline && a.offline.mode === 'proxy').map(a => a.folder);
  } catch (e) { return []; }
}
async function hubApps() {
  try {
    const r = await caches.match(BASE + 'apps.json') || await fetch(BASE + 'apps.json');
    const d = await r.clone().json();
    return d.apps.filter(a => a.status === 'live' && a.offline && a.offline.mode === 'hub').map(a => a.folder);
  } catch (e) { return []; }
}
async function hubExtraFiles(folder) {   // v1.3.0: files an app loads by script (e.g. Blazor _framework/*.wasm)
  try {
    const r = await caches.match(BASE + 'apps.json') || await fetch(BASE + 'apps.json');
    const d = await r.clone().json();
    const a = d.apps.find(x => x.folder === folder);
    return (a && a.offline && Array.isArray(a.offline.files)) ? a.offline.files.filter(f => typeof f === 'string' && !f.includes('..') && !/^[a-z]+:/i.test(f)) : [];
  } catch (e) { return []; }
}
function rebuild(res) {   // same bytes, fresh Response (avoids redirected/opaque issues on navigation)
  return res.blob().then(b => new Response(b, { status: res.status, statusText: res.statusText, headers: res.headers }));
}

/* run/<folder>/<path>  ->  /<folder>/<path> on the same site */
async function handleRun(req, url) {
  const rest = url.pathname.slice(new URL(RUN).pathname.length);      // "<folder>/<path>"
  const slash = rest.indexOf('/');
  const folder = slash < 0 ? rest : rest.slice(0, slash);
  let path = slash < 0 ? '' : rest.slice(slash + 1);
  if (!folder || path.split('/').includes('..') || !(await proxiedFolders()).includes(folder)) {
    return new Response('ไม่พบโปรแกรมนี้ในหน้ารวม', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
  if (slash < 0) return Response.redirect(RUN + folder + '/', 302);
  if (!path || path.endsWith('/')) path += 'index.html';
  const target = new URL('/' + folder + '/' + path + url.search, url.origin).href;
  const cache = await caches.open(APPS_CACHE);
  try {
    const res = await Promise.race([fetch(target, { cache: 'no-cache' }), timeout(7000)]);
    if (res.ok) { cache.put(target, res.clone()); return rebuild(res); }
    const hit = await cache.match(target);
    return hit ? rebuild(hit) : res;
  } catch (e) {
    const hit = await cache.match(target, { ignoreSearch: true });
    if (hit) return rebuild(hit);
    return new Response('<!doctype html><meta charset=utf-8><body style="font-family:sans-serif;padding:30px">' +
      '<h2>ยังไม่มีสำเนาออฟไลน์ของไฟล์นี้</h2><p>ต่อเน็ตแล้วกด ⬇ “บันทึกไว้ใช้ออฟไลน์” ที่การ์ดของโปรแกรมในหน้ารวมก่อน</p><a href="' + BASE + '">← กลับหน้ารวม</a>',
      { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
}

/* apps/<id>/<path> : hosted app. Network first with NO timeout while online, so
   the newest version always opens first; the saved copy is only for offline. */
function hostedKey(url) {   // ".../apps/rcdc/" and ".../apps/rcdc/index.html" share one cache entry
  const u = new URL(url); u.search = ''; u.hash = '';
  if (u.pathname.endsWith('/')) u.pathname += 'index.html';
  return u.href;
}
async function handleHosted(req, url) {
  const cache = await caches.open(APPS_CACHE);
  const key = hostedKey(url.href);
  try {
    const res = await fetch(req, { cache: 'no-cache' });
    if (res.ok) cache.put(key, res.clone());
    return res;
  } catch (e) {
    const hit = await cache.match(key);
    if (hit) return rebuild(hit);
    return new Response('<!doctype html><meta charset=utf-8><body style="font-family:sans-serif;padding:30px">' +
      '<h2>ยังไม่มีสำเนาออฟไลน์ของโปรแกรมนี้</h2><p>ต่อเน็ตแล้วเปิดโปรแกรมนี้หนึ่งครั้ง หรือกด ⬇ “บันทึกไว้ใช้ออฟไลน์” ที่การ์ดในหน้ารวม</p><a href="' + BASE + '">← กลับหน้ารวม</a>',
      { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (url.href.startsWith(RUN)) { e.respondWith(handleRun(req, url)); return; }
    if (url.href.startsWith(HOSTED)) { e.respondWith(handleHosted(req, url)); return; }
    if (url.href.startsWith(BASE)) {
      const isDoc = req.mode === 'navigate' || /\.(html|json|webmanifest)$/i.test(url.pathname) || url.pathname.endsWith('/');
      e.respondWith(isDoc ? networkFirst(req, SHELL) : staleWhileRevalidate(req, SHELL));
      return;
    }
    return; // other apps' own files (version checks etc.) go straight to the network
  }
  if (V.CDN_HOSTS.includes(url.hostname)) e.respondWith(staleWhileRevalidate(req, CDN_CACHE));
});

/* ---------- messages from the page ---------- */
async function cacheApp(baseUrl) {
  const base = new URL(baseUrl);
  if (base.origin !== self.location.origin) throw new Error('ต่างโดเมน');
  let allowed = false;
  if (base.href.startsWith(HOSTED)) {
    const folder = base.href.slice(BASE.length).replace(/\/$/, '');          // "apps/<id>"
    allowed = (await hubApps()).includes(folder);
  } else {
    const folder = base.pathname.split('/').filter(Boolean)[0];
    allowed = (await proxiedFolders()).includes(folder);
  }
  if (!allowed) throw new Error('โปรแกรมนี้ไม่ได้ตั้งค่าให้บันทึกผ่านหน้ารวม');
  const apps = await caches.open(APPS_CACHE), cdn = await caches.open(CDN_CACHE);
  const indexUrl = new URL('index.html', base).href;
  const res = await fetch(indexUrl, { cache: 'no-cache' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const html = await res.clone().text();
  await apps.put(indexUrl, res);   // hosted apps: same key hostedKey() uses
  let count = 1, bytes = html.length;
  const found = V.assetsFromHtml(html);
  if (base.href.startsWith(HOSTED)) {   // v1.3.0: plus the files listed in apps.json offline.files
    const extra = await hubExtraFiles(base.href.slice(BASE.length).replace(/\/$/, ''));
    for (const f of extra) if (!found.local.includes(f)) found.local.push(f);
  }
  for (const u of found.local) {
    try { const r = await fetch(new URL(u, base).href, { cache: 'no-cache' }); if (r.ok) { const b = await r.clone().blob(); await apps.put(new URL(u, base).href, r); count++; bytes += b.size; } } catch (e) {}
  }
  for (const u of found.cdn) {
    try {
      let r = await fetch(u, { mode: 'cors' }).catch(() => fetch(u, { mode: 'no-cors' }));
      if (r && (r.ok || r.type === 'opaque')) { await cdn.put(u, r.clone()); count++; if (r.ok) bytes += (await r.blob()).size; }
    } catch (e) {}
  }
  return { count, bytes };
}

self.addEventListener('message', e => {
  const d = e.data || {}, port = e.ports && e.ports[0];
  if (d.type === 'skip-waiting') { self.skipWaiting(); return; }
  if (d.type === 'cache-app' && port) {
    e.waitUntil(cacheApp(d.url)
      .then(r => port.postMessage(Object.assign({ ok: true }, r)))
      .catch(err => port.postMessage({ ok: false, error: err.message })));
  }
});
