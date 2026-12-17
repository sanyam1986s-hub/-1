/* ==========================================================================
 * Bobo Hub — hub.js  (UI + data flow)
 * Data   : apps.json (catalogue)  -> state in localStorage 'bobo.hub.state'
 * Logic  : js/version-core.js (pure functions, unit-tested)
 * Offline: sw.js (hub shell + proxied copies under run/<folder>/ + hosted apps under apps/<id>/)
 * ========================================================================== */
(function () {
  'use strict';
  const HUB_VERSION = '1.3.4';
  const V = window.BoboVersion;
  const $ = s => document.querySelector(s);
  const KEY = 'bobo.hub.state';
  const CHECK_EVERY_MS = 30 * 60 * 1000;   // auto check while open
  const STALE_MS = 15 * 60 * 1000;         // re-check when tab returns after this long

  /* ---------------- state ---------------- */
  const S = load();
  function load() {
    let s = {};
    try { s = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) {}
    return Object.assign({ seen: {}, detected: {}, fav: [], recent: [], log: [], notified: {}, lastCheck: 0, logRead: 0, offline: {}, usage: {}, rating: {}, notes: {} }, s);
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} }

  let CATS = [], APPS = [], filter = 'all', query = '';

  /* ---------------- helpers ---------------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const abs = u => new URL(u, location.href).href;
  const live = a => a.status === 'live';
  function verOf(a) {
    const d = S.detected[a.id];
    return (d && d.version) || a.knownVersion || null;
  }
  /* ---- per-device usage log, star ratings, comments (v1.1.0) ---- */
  const MAX_NOTE = 500;
  function useOf(id) { return S.usage[id] || { n: 0, last: 0, first: 0, days: {} }; }
  function logUse(id) {
    const u = useOf(id), d = new Date().toISOString().slice(0, 10);
    u.n++; u.last = Date.now(); u.first = u.first || u.last;
    u.days = u.days || {}; u.days[d] = (u.days[d] || 0) + 1;
    const keys = Object.keys(u.days).sort(); while (keys.length > 60) delete u.days[keys.shift()];  // keep 60 days
    S.usage[id] = u;
  }
  function stars(id, big) {
    const r = S.rating[id] || 0;
    let h = '<span class="stars' + (big ? ' big' : '') + '" role="radiogroup" aria-label="ให้ดาว">';
    for (let i = 1; i <= 5; i++) h += '<button type="button" class="star' + (i <= r ? ' on' : '') + '" data-rate="' + esc(id) + ':' + i + '" role="radio" aria-checked="' + (i === r) + '" title="ให้ ' + i + ' ดาว">★</button>';
    return h + '</span>';
  }
  function isNew(a) {
    const d = S.detected[a.id], seen = S.seen[a.id];
    return !!(d && seen && V.diffState(seen, d).isNew);
  }
  function timeAgo(t) {
    if (!t) return '';
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return 'เมื่อสักครู่';
    if (m < 60) return m + ' นาทีที่แล้ว';
    const h = Math.round(m / 60);
    if (h < 24) return h + ' ชั่วโมงที่แล้ว';
    return V.thaiDate(new Date(t));
  }
  async function fetchText(url, ms) {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), ms || 9000);
    try {
      const r = await fetch(url, { cache: 'no-store', signal: ctl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return { text: await r.text(), modified: r.headers.get('last-modified') };
    } finally { clearTimeout(to); }
  }

  /* ---------------- toasts ---------------- */
  function toast(title, body, actions, ms) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = '<b>' + esc(title) + '</b>' + (body ? '<div>' + body + '</div>' : '');
    if (actions && actions.length) {
      const row = document.createElement('div'); row.className = 'act';
      actions.forEach(a => {
        const b = document.createElement('button'); b.textContent = a.label; if (a.ghost) b.className = 'ghost';
        b.onclick = () => { el.remove(); a.run && a.run(); }; row.appendChild(b);
      });
      el.appendChild(row);
    }
    $('#toasts').appendChild(el);
    if (ms !== 0) setTimeout(() => el.remove(), ms || 6500);
    return el;
  }

  /* ---------------- render ---------------- */
  function matches(a) {
    if (filter === 'fav' && !S.fav.includes(a.id)) return false;
    if (filter !== 'all' && filter !== 'fav' && a.category !== filter) return false;
    if (!query) return true;
    const cat = CATS.find(c => c.id === a.category) || {};
    const hay = [a.name, a.short, a.desc, (a.standards || []).join(' '), (a.tips || []).join(' '), a.goodFor, cat.name].join(' ').toLowerCase();
    return query.toLowerCase().split(/\s+/).every(w => hay.includes(w));
  }

  function renderStats() {
    const liveApps = APPS.filter(live);
    const off = liveApps.filter(a => S.offline[a.id]).length;
    const upd = liveApps.filter(isNew).length;
    const soon = APPS.length - liveApps.length;
    $('#stats').innerHTML =
      '<div class="stat"><b>' + liveApps.length + '</b>พร้อมใช้งาน</div>' +
      '<div class="stat"><b>' + off + '/' + liveApps.length + '</b>พร้อมออฟไลน์</div>' +
      '<div class="stat"><b>' + upd + '</b>อัปเดตใหม่</div>' +
      '<div class="stat"><b>' + soon + '</b>กำลังพัฒนา</div>' +
      '<button class="stat" id="btnAllOff" style="cursor:pointer;color:#fff;font:inherit;text-align:left"><b>⬇</b>เตรียมใช้ออฟไลน์ทั้งหมด</button>';
    $('#btnAllOff').onclick = saveAllOffline;
  }

  function renderChips() {
    const n = id => APPS.filter(a => id === 'all' ? true : id === 'fav' ? S.fav.includes(a.id) : a.category === id).length;
    const items = [{ id: 'all', icon: '✨', name: 'ทั้งหมด' }, { id: 'fav', icon: '⭐', name: 'รายการโปรด' }].concat(CATS);
    $('#chips').innerHTML = items.map(c =>
      '<button class="chip' + (filter === c.id ? ' on' : '') + '" data-f="' + esc(c.id) + '">' + c.icon + ' ' + esc(c.name) + ' <span class="n">' + n(c.id) + '</span></button>').join('');
  }

  function renderRecent() {
    const list = S.recent.map(r => APPS.find(a => a.id === r.id)).filter(a => a && live(a)).slice(0, 6);
    $('#recentSec').hidden = !list.length || !!query || filter !== 'all';
    $('#recent').innerHTML = list.map(a =>
      '<a class="rc" href="' + esc(a.url) + '" data-launch="' + esc(a.id) + '"><img src="' + esc(a.icon) + '" alt="" style="background:linear-gradient(135deg,' + a.accent[0] + ',' + a.accent[1] + ');padding:5px">' +
      '<span>' + esc(a.short) + '<small>' + (verOf(a) ? 'v' + esc(verOf(a)) : 'เปิดใช้งาน') + '</small></span></a>').join('');
  }

  function card(a) {
    const v = verOf(a), d = S.detected[a.id] || {};
    const fav = S.fav.includes(a.id);
    const style = '--a1:' + a.accent[0] + ';--a2:' + a.accent[1];
    const badges = [];
    if (v) badges.push('<span class="ver">v' + esc(v) + '</span>');
    if (live(a) && isNew(a)) badges.push('<span class="new">✨ อัปเดตใหม่</span>');
    if (live(a)) badges.push(S.offline[a.id] ? '<span class="off-ok">● ใช้ออฟไลน์ได้</span>' : '<span class="dim">○ ต้องต่อเน็ต</span>');
    if (!live(a)) badges.push('<span class="dim">' + (a.status === 'repo' ? 'มีโค้ดใน GitHub · ยังไม่เปิดเว็บ' : 'ไฟล์อยู่ใน Google Drive · ยังไม่ขึ้นเว็บ') + '</span>');
    // v1.1.3: cards not on the web yet show the newest file recorded in Google Drive (apps.json driveLatest)
    const dl = !live(a) && a.driveLatest;
    const when = d.modified ? '<div class="dim" style="margin-top:4px">อัปเดตล่าสุด ' + esc(V.thaiDate(d.modified)) + '</div>'
      : dl ? '<div class="dim drive-latest" style="margin-top:4px" title="' + esc(dl.file) + '">ไฟล์ล่าสุดใน Drive ' + esc(V.thaiDate(new Date(dl.date))) + '</div>' : '';
    const u = useOf(a.id), nn = (S.notes[a.id] || []).length;
    const useLine = live(a) ? '<div class="usebar">' + stars(a.id) +
      '<span class="uses" title="จำนวนครั้งที่เปิดบนเครื่องนี้">' + (u.n ? '▶ เปิดแล้ว ' + u.n + ' ครั้ง · ' + esc(timeAgo(u.last)) : '▶ ยังไม่เคยเปิดบนเครื่องนี้') + '</span></div>' : '';
    const head =
      '<div class="ic"><img src="' + esc(a.icon) + '" alt=""></div>' +
      '<div class="ttl"><h3>' + esc(a.name) + '</h3><div class="meta">' + badges.join('') + '</div>' + when + '</div>';
    const tips = a.tips ? '<div class="tips" id="tips-' + esc(a.id) + '"><b>💡 เริ่มใช้งานใน ' + a.tips.length + ' ขั้น</b><ol>' +
      a.tips.map(t => '<li>' + esc(t) + '</li>').join('') + '</ol>' + (a.goodFor ? '<div class="good">เหมาะกับ: ' + esc(a.goodFor) + '</div>' : '') + '</div>' : '';
    const tags = '<div class="tags">' + (a.standards || []).map(s => '<span class="tag">' + esc(s) + '</span>').join('') + '</div>';
    if (live(a)) {
      return '<article class="card" style="' + style + '" data-id="' + esc(a.id) + '">' +
        '<a class="launch" href="' + esc(a.url) + '" data-launch="' + esc(a.id) + '" title="คลิกเพื่อเปิด ' + esc(a.name) + '">' + head + '</a>' +
        '<p class="desc">' + esc(a.desc) + '</p>' + useLine + tags + tips +
        '<div class="foot"><a class="go" href="' + esc(a.url) + '" data-launch="' + esc(a.id) + '">เปิดใช้งาน ➜</a>' +
        '<button class="sbtn" data-tips="' + esc(a.id) + '" title="คำแนะนำการใช้งาน">💡</button>' +
        '<button class="sbtn cm" data-sheet="' + esc(a.id) + '" title="รายละเอียด คู่มือย่อ ดาว และความคิดเห็น">💬' + (nn ? '<i>' + nn + '</i>' : '') + '</button>' +
        '<button class="sbtn" data-off="' + esc(a.id) + '" title="' + (S.offline[a.id] ? 'อัปเดตสำเนาออฟไลน์' : 'บันทึกไว้ใช้ออฟไลน์') + '">' + (S.offline[a.id] ? '✅' : '⬇') + '</button>' +
        '<button class="sbtn' + (fav ? ' on' : '') + '" data-fav="' + esc(a.id) + '" title="รายการโปรด">' + (fav ? '★' : '☆') + '</button></div></article>';
    }
    return '<article class="card soon" style="' + style + '" data-id="' + esc(a.id) + '">' +
      '<div class="launch" tabindex="-1">' + head + '</div><p class="desc">' + esc(a.desc) + '</p>' + tags +
      '<div class="foot"><span class="go" aria-disabled="true">🛠️ ยังไม่ขึ้นเว็บ</span>' +
      '<button class="sbtn' + (fav ? ' on' : '') + '" data-fav="' + esc(a.id) + '" title="รายการโปรด">' + (fav ? '★' : '☆') + '</button></div></article>';
  }

  function renderSections() {
    const list = APPS.filter(matches);
    let html = '';
    if (!list.length) html = '<div class="empty">ไม่พบโปรแกรมที่ตรงกับ “' + esc(query) + '” ลองพิมพ์คำอื่น เช่น anchor, BOQ, 3D</div>';
    else if (query || filter === 'fav') html = '<section class="sec"><div class="grid">' + list.map(card).join('') + '</div></section>';
    else CATS.forEach(c => {
      const items = list.filter(a => a.category === c.id);
      if (!items.length) return;
      html += '<section class="sec" id="cat-' + esc(c.id) + '"><div class="sec-h"><h2>' + c.icon + ' ' + esc(c.name) + '</h2><p>' + esc(c.desc) + '</p></div>' +
        '<div class="grid">' + items.map(card).join('') + '</div></section>';
    });
    $('#sections').innerHTML = html;
  }

  function renderLog() {
    const unread = S.log.filter(l => l.at > S.logRead).length;
    $('#logBadge').hidden = !unread; $('#logBadge').textContent = unread;
    $('#logList').innerHTML = S.log.length ? S.log.slice().reverse().slice(0, 30).map(l =>
      '<li><b>' + esc(l.name) + '</b> ' + (l.to ? (l.from ? 'v' + esc(l.from) + ' → ' : '') + '<b>v' + esc(l.to) + '</b>' : 'มีการปรับปรุงใหม่') +
      '<br><small>' + (l.modified ? 'ปรับปรุงเมื่อ ' + esc(V.thaiDate(l.modified)) + ' · ' : '') + 'พบเมื่อ ' + esc(timeAgo(l.at)) + '</small></li>').join('')
      : '<li><small>ยังไม่มีการอัปเดตใหม่ ระบบจะตรวจให้อัตโนมัติทุกครั้งที่เปิดหน้านี้และทุก 30 นาที</small></li>';
  }

  function renderAll() {
    renderStats(); renderChips(); renderRecent(); renderSections(); renderLog();
    $('#lastCheck').textContent = S.lastCheck ? 'ตรวจอัปเดตล่าสุด ' + timeAgo(S.lastCheck) : 'ยังไม่ได้ตรวจอัปเดต';
    document.dispatchEvent(new CustomEvent('bobo:rendered'));   // js/fx.js: reveal, tilt, scrollspy
  }

  /* ---------------- version detection ---------------- */
  async function detect(a) {
    const src = a.version || { type: 'fingerprint', url: a.url + 'index.html' };
    const r = await fetchText(src.url);
    const out = { hash: V.fingerprint(r.text), modified: r.modified || null, checkedAt: Date.now(), version: null };
    if (src.type === 'manifest') out.version = V.versionFromManifest(r.text, src.field);
    else out.version = V.versionFromHtml(r.text, src.type === 'regex' ? src.pattern : null);
    return out;
  }

  let checking = false;
  async function checkAll(manual) {
    if (checking) return;
    if (!navigator.onLine) { if (manual) toast('ตอนนี้ออฟไลน์อยู่', 'ระบบจะตรวจหาเวอร์ชันใหม่ให้เองเมื่อกลับมาต่อเน็ต'); return; }
    checking = true; $('#icCheck').classList.add('spin');
    const found = [], failed = [];
    await Promise.all(APPS.filter(live).map(async a => {
      try {
        const now = await detect(a);
        const seen = S.seen[a.id];
        const diff = V.diffState(seen, now);
        if (diff.kind === 'first') S.seen[a.id] = { version: now.version, hash: now.hash };
        const prev = S.detected[a.id];
        S.detected[a.id] = now;
        if (diff.isNew) {
          const key = (now.version || '') + '|' + now.hash;
          if (S.notified[a.id] !== key) {
            S.notified[a.id] = key;
            S.log.push({ id: a.id, name: a.name, from: seen && seen.version, to: now.version, modified: now.modified, at: Date.now() });
            if (S.log.length > 100) S.log = S.log.slice(-100);
            found.push(a);
          }
        }
        // keep the offline copy current: re-cache when the app's page changed
        if (S.offline[a.id] && prev && prev.hash && prev.hash !== now.hash) saveOffline(a, true);
      } catch (e) { failed.push(a); }
    }));
    S.lastCheck = Date.now(); save();
    checking = false; $('#icCheck').classList.remove('spin');
    renderAll();
    if (found.length) {
      toast('✨ มีเวอร์ชันใหม่ ' + found.length + ' โปรแกรม',
        found.map(a => '• ' + esc(a.short) + (verOf(a) ? ' v' + esc(verOf(a)) : ' (ปรับปรุงใหม่)')).join('<br>'),
        [{ label: 'ดูรายละเอียด', run: openDrawer }], 10000);
    } else if (manual) {
      toast(failed.length ? 'ตรวจได้ไม่ครบ' : 'ทุกโปรแกรมเป็นเวอร์ชันล่าสุดแล้ว ✓',
        failed.length ? 'ติดต่อไม่ได้: ' + failed.map(a => esc(a.short)).join(', ') + ' ลองใหม่อีกครั้งภายหลัง' : '');
    }
    checkHubUpdate();
  }

  /* ---------------- offline ---------------- */
  async function swMessage(msg, ms) {
    const reg = await navigator.serviceWorker.ready;
    const sw = navigator.serviceWorker.controller || reg.active;
    if (!sw) throw new Error('no service worker');
    return new Promise((res, rej) => {
      const ch = new MessageChannel();
      const to = setTimeout(() => rej(new Error('timeout')), ms || 60000);
      ch.port1.onmessage = e => { clearTimeout(to); e.data && e.data.ok ? res(e.data) : rej(new Error((e.data && e.data.error) || 'failed')); };
      sw.postMessage(msg, [ch.port2]);
    });
  }
  async function ownSwReady(a) {
    if (!('serviceWorker' in navigator)) return false;
    const regs = await navigator.serviceWorker.getRegistrations();
    const scope = abs(a.url);
    return regs.some(r => r.scope === scope && (r.active || r.waiting || r.installing));
  }
  function warmInFrame(a) {
    return new Promise(res => {
      const f = document.createElement('iframe');
      f.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;bottom:0;left:0;border:0';
      f.setAttribute('aria-hidden', 'true'); f.src = a.url;
      let n = 0;
      const poll = setInterval(async () => {
        n++;
        if (await ownSwReady(a) || n > 20) { clearInterval(poll); setTimeout(() => { f.remove(); res(); }, 2500); }
      }, 1000);
      document.body.appendChild(f);
    });
  }
  async function saveOffline(a, quiet) {
    if (!('serviceWorker' in navigator)) { if (!quiet) toast('เบราว์เซอร์นี้ไม่รองรับโหมดออฟไลน์', 'ลองใช้ Chrome, Edge หรือ Safari รุ่นใหม่'); return false; }
    if (!navigator.onLine) { if (!quiet) toast('ต้องต่อเน็ตก่อน', 'การบันทึกไว้ใช้ออฟไลน์ต้องดาวน์โหลดโปรแกรมหนึ่งครั้ง'); return false; }
    const btn = document.querySelector('[data-off="' + a.id + '"]');
    if (btn) { btn.disabled = true; btn.textContent = '⏳'; }
    let ok = false, detail = '';
    try {
      if (a.offline && a.offline.mode === 'own-sw') {
        await warmInFrame(a);
        ok = await ownSwReady(a);
        detail = ok ? 'โปรแกรมนี้มีระบบออฟไลน์ของตัวเอง เปิดได้แม้ไม่มีเน็ต' : 'ยังติดตั้งระบบออฟไลน์ของโปรแกรมไม่สำเร็จ ลองเปิดโปรแกรมหนึ่งครั้งแล้วกดใหม่';
      } else {
        const r = await swMessage({ type: 'cache-app', id: a.id, url: abs(a.url) }, 120000);
        ok = true; detail = 'บันทึกไฟล์ ' + r.count + ' รายการ (' + Math.round(r.bytes / 1024) + ' KB)';
      }
    } catch (e) { ok = false; detail = 'บันทึกไม่สำเร็จ: ' + esc(e.message); }
    if (ok) S.offline[a.id] = Date.now(); else delete S.offline[a.id];
    save(); renderAll();
    if (!quiet) toast(ok ? '✅ ' + a.short + ' พร้อมใช้ออฟไลน์' : '⚠️ ' + a.short, detail);
    return ok;
  }
  async function saveAllOffline() {
    const list = APPS.filter(live);
    toast('กำลังเตรียมใช้ออฟไลน์ทั้งหมด', list.length + ' โปรแกรม อาจใช้เวลาสักครู่');
    let ok = 0;
    for (const a of list) if (await saveOffline(a, true)) ok++;
    toast(ok === list.length ? '✅ พร้อมใช้ออฟไลน์ครบทุกโปรแกรม' : 'เตรียมออฟไลน์ได้ ' + ok + '/' + list.length + ' โปรแกรม',
      ok === list.length ? 'ปิดเน็ตแล้วเปิดหน้านี้ คลิกไอคอนได้ตามปกติ' : 'โปรแกรมที่ยังไม่พร้อมให้กด ⬇ ที่การ์ดอีกครั้ง');
  }
  async function refreshOfflineFlags() {
    if (!('serviceWorker' in navigator) || !window.caches) return;
    for (const a of APPS.filter(live)) {
      let ok = false;
      try {
        if (a.offline && a.offline.mode === 'own-sw') ok = await ownSwReady(a);
        else ok = !!(await caches.match(abs(a.url) + 'index.html'));
      } catch (e) {}
      if (ok) S.offline[a.id] = S.offline[a.id] || Date.now(); else delete S.offline[a.id];
    }
    save(); renderAll();
  }

  /* ---------------- launch ---------------- */
  function launch(id, ev) {
    const a = APPS.find(x => x.id === id);
    if (!a) return;
    S.recent = [{ id, t: Date.now() }].concat(S.recent.filter(r => r.id !== id)).slice(0, 8);
    logUse(id);
    const d = S.detected[id];
    if (d) S.seen[id] = { version: d.version, hash: d.hash };   // opening clears the "new" badge
    save();
    // offline + proxied app -> open the hub's saved copy
    if (!navigator.onLine && a.offline && a.offline.mode === 'proxy' && S.offline[id]) {
      ev.preventDefault();
      location.href = 'run/' + a.folder + '/';
      return;
    }
    // apps open in a new tab: refresh the cards so the open count / recent list are current when they come back
    setTimeout(renderAll, 250);
  }

  /* ---------------- hub self-update ---------------- */
  let swReg = null;
  async function checkHubUpdate() {
    try {
      const r = await fetchText('version.json');
      const v = JSON.parse(r.text);
      if (V.compareVersions(v.version, HUB_VERSION) === 1 && swReg) swReg.update();
    } catch (e) {}
  }
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('sw.js').then(reg => {
      swReg = reg;
      const ask = w => toast('🎀 Bobo Suite มีเวอร์ชันใหม่', 'กดโหลดใหม่เพื่อใช้หน้ารวมเวอร์ชันล่าสุด',
        [{ label: 'โหลดใหม่', run: () => w.postMessage({ type: 'skip-waiting' }) }, { label: 'ภายหลัง', ghost: true }], 0);
      if (reg.waiting && navigator.serviceWorker.controller) ask(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) ask(w); });
      });
      refreshOfflineFlags();
    }).catch(() => {});
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
  }

  /* ---------------- app sheet: guide, stars, comments, usage ---------------- */
  let sheetId = null;
  function openSheet(id) {
    const a = APPS.find(x => x.id === id); if (!a) return;
    sheetId = id;
    const u = useOf(id), notes = S.notes[id] || [], v = verOf(a);
    const days = Object.keys(u.days || {}).sort().slice(-14);
    const peak = Math.max(1, ...days.map(k => u.days[k]));
    const spark = days.length ? '<div class="spark" title="จำนวนครั้งที่เปิดต่อวัน (14 วันล่าสุดที่มีการใช้)">' + days.map(k =>
      '<span style="height:' + Math.max(8, Math.round(u.days[k] / peak * 100)) + '%" title="' + esc(k) + ': ' + u.days[k] + ' ครั้ง"></span>').join('') + '</div>' : '';
    $('#sheetBody').innerHTML =
      '<div class="sh-head" style="--a1:' + a.accent[0] + ';--a2:' + a.accent[1] + '"><div class="ic"><img src="' + esc(a.icon) + '" alt=""></div>' +
      '<div><h3>' + esc(a.name) + '</h3><div class="meta">' + (v ? '<span class="ver">v' + esc(v) + '</span>' : '') + stars(id, true) + '</div></div></div>' +
      '<div class="sh-grid">' +
        '<div class="kpi"><b>' + u.n + '</b>ครั้งที่เปิด</div>' +
        '<div class="kpi"><b>' + (u.last ? esc(timeAgo(u.last)) : '–') + '</b>ใช้ล่าสุด</div>' +
        '<div class="kpi"><b>' + (S.rating[id] ? S.rating[id] + '/5' : '–') + '</b>คะแนนของคุณ</div>' +
        '<div class="kpi"><b>' + notes.length + '</b>ความคิดเห็น</div>' +
      '</div>' + spark +
      (a.tips ? '<h4>💡 วิธีใช้แบบย่อ</h4><ol class="sh-tips">' + a.tips.map(t => '<li>' + esc(t) + '</li>').join('') + '</ol>' +
        (a.goodFor ? '<p class="dim">เหมาะกับ: ' + esc(a.goodFor) + '</p>' : '') : '<p class="dim">' + esc(a.desc) + '</p>') +
      '<h4>💬 ความคิดเห็น / บันทึกการใช้งาน</h4>' +
      '<form class="cm-form" id="cmForm"><textarea id="cmText" maxlength="' + MAX_NOTE + '" rows="3" placeholder="เช่น ใช้ตรวจ Support ท่อ 6&quot; ที่โรงงาน JL5 ผลตรงกับคำนวณมือ / อยากให้เพิ่มหน้าตัด C"></textarea>' +
      '<div class="cm-row"><small id="cmCount">0/' + MAX_NOTE + '</small><button class="go" type="submit">บันทึกความคิดเห็น</button></div></form>' +
      '<ul class="cm-list">' + (notes.length ? notes.slice().reverse().map((n, i) =>
        '<li><p>' + esc(n.text) + '</p><small>' + esc(new Date(n.at).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })) +
        ' · <button type="button" class="link" data-delnote="' + (notes.length - 1 - i) + '">ลบ</button></small></li>').join('')
        : '<li class="dim">ยังไม่มีความคิดเห็น เขียนข้อสังเกต ปัญหาที่เจอ หรือสิ่งที่อยากให้ปรับปรุงไว้ได้เลย</li>') + '</ul>' +
      '<p class="dim small">ดาว ความคิดเห็น และสถิติการใช้งาน เก็บไว้ในเครื่องนี้เท่านั้น (ไม่ส่งขึ้นอินเทอร์เน็ต) สำรองหรือย้ายเครื่องได้จากปุ่ม 📊 สถิติ → ส่งออก</p>' +
      (live(a) ? '<a class="go wide" href="' + esc(a.url) + '" data-launch="' + esc(a.id) + '">เปิดใช้งาน ' + esc(a.short) + ' ➜</a>' : '');
    const ta = $('#cmText');
    ta.addEventListener('input', () => { $('#cmCount').textContent = ta.value.length + '/' + MAX_NOTE; });
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('#cmForm').requestSubmit ? $('#cmForm').requestSubmit() : $('#cmForm').dispatchEvent(new Event('submit', { cancelable: true })); } });
    $('#cmForm').addEventListener('submit', e => {
      e.preventDefault();
      const t = ta.value.trim().slice(0, MAX_NOTE); if (!t) return;
      (S.notes[id] = S.notes[id] || []).push({ at: Date.now(), text: t });
      save(); renderAll(); openSheet(id); toast('💬 บันทึกความคิดเห็นแล้ว', esc(a.short));
    });
    const dlg = $('#sheet');
    if (dlg.showModal && !dlg.open) dlg.showModal(); else dlg.setAttribute('open', '');
  }
  function closeDlg(sel) { const d = $(sel); if (d.close) d.close(); else d.removeAttribute('open'); if (sel === '#sheet') sheetId = null; }

  function openStats() {
    const rows = APPS.filter(live).map(a => ({ a, u: useOf(a.id) })).sort((x, y) => y.u.n - x.u.n || (y.u.last - x.u.last));
    const total = rows.reduce((t, r) => t + r.u.n, 0), top = Math.max(1, ...rows.map(r => r.u.n));
    const rated = APPS.filter(a => S.rating[a.id]);
    const avg = rated.length ? (rated.reduce((t, a) => t + S.rating[a.id], 0) / rated.length).toFixed(1) : '–';
    const ncm = Object.values(S.notes).reduce((t, l) => t + l.length, 0);
    $('#statsBody').innerHTML =
      '<div class="sh-grid"><div class="kpi"><b>' + total + '</b>เปิดใช้ทั้งหมด</div><div class="kpi"><b>' + rows.filter(r => r.u.n).length + '/' + rows.length + '</b>โปรแกรมที่เคยใช้</div>' +
      '<div class="kpi"><b>' + avg + '</b>ดาวเฉลี่ย</div><div class="kpi"><b>' + ncm + '</b>ความคิดเห็น</div></div>' +
      '<h4>🏆 โปรแกรมที่ใช้บ่อย</h4><ol class="rank">' + rows.map(r =>
        '<li><button type="button" class="rank-btn" data-sheet="' + esc(r.a.id) + '"><img src="' + esc(r.a.icon) + '" alt="" style="background:linear-gradient(135deg,' + r.a.accent[0] + ',' + r.a.accent[1] + ')">' +
        '<span class="nm">' + esc(r.a.short) + (S.rating[r.a.id] ? ' <small>★' + S.rating[r.a.id] + '</small>' : '') + '</span>' +
        '<span class="bar"><i style="width:' + Math.round(r.u.n / top * 100) + '%"></i></span><b>' + r.u.n + '</b></button></li>').join('') + '</ol>' +
      '<div class="cm-row"><button class="ibtn" type="button" id="btnExport">⬇ ส่งออก (สำรอง)</button>' +
      '<label class="ibtn" for="impFile">⬆ นำเข้า</label><input type="file" id="impFile" accept="application/json" hidden></div>' +
      '<p class="dim small">ตัวเลขนับเฉพาะการเปิดจากหน้ารวมบนเครื่องนี้ ส่งออกเป็นไฟล์ JSON เพื่อสำรองหรือย้ายไปเครื่องอื่นได้</p>';
    $('#btnExport').onclick = () => {
      const data = { app: 'Bobo Engineering Suite', kind: 'usage-ratings-notes', version: HUB_VERSION, exported: new Date().toISOString(), usage: S.usage, rating: S.rating, notes: S.notes };
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      a.download = 'bobo-suite-usage-' + new Date().toISOString().slice(0, 10) + '.json'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    };
    $('#impFile').onchange = async e => {
      try {
        const d = JSON.parse(await e.target.files[0].text());
        if (d.kind !== 'usage-ratings-notes') throw new Error('ไม่ใช่ไฟล์สถิติของ Bobo Suite');
        const ids = new Set(APPS.map(a => a.id));
        for (const [id, u] of Object.entries(d.usage || {})) if (ids.has(id) && u && typeof u.n === 'number') {
          const m = useOf(id); m.n = Math.max(m.n, u.n); m.last = Math.max(m.last || 0, u.last || 0); m.first = Math.min(m.first || Infinity, u.first || Infinity) || 0;
          m.days = Object.assign({}, u.days || {}, m.days || {}); S.usage[id] = m;
        }
        for (const [id, r] of Object.entries(d.rating || {})) if (ids.has(id) && r >= 1 && r <= 5 && !S.rating[id]) S.rating[id] = Math.round(r);
        for (const [id, l] of Object.entries(d.notes || {})) if (ids.has(id) && Array.isArray(l)) {
          const have = new Set((S.notes[id] || []).map(n => n.at + n.text));
          S.notes[id] = (S.notes[id] || []).concat(l.filter(n => n && n.text && !have.has(n.at + n.text)).map(n => ({ at: +n.at || Date.now(), text: String(n.text).slice(0, MAX_NOTE) })));
        }
        save(); renderAll(); openStats(); toast('✅ นำเข้าสถิติแล้ว', 'รวมกับข้อมูลเดิมในเครื่องนี้');
      } catch (err) { toast('นำเข้าไม่สำเร็จ', esc(err.message)); }
    };
    const dlg = $('#statsDlg');
    if (dlg.showModal && !dlg.open) dlg.showModal(); else dlg.setAttribute('open', '');
  }

  /* rotating "tip of the moment" under the search box: one real tip from a live app */
  let tipIdx = 0, tipTimer = null;
  function renderTip() {
    const pool = [];
    APPS.filter(live).forEach(a => (a.tips || []).forEach(t => pool.push({ a, t })));
    if (!pool.length) return;
    const start = Math.floor(Date.now() / 86400000) % pool.length;   // different first tip each day
    const show = () => {
      const p = pool[(start + tipIdx) % pool.length];
      $('#tip').innerHTML = '<span class="tip-k">💡 เคล็ดลับ</span><button type="button" class="tip-a" data-sheet="' + esc(p.a.id) + '">' + esc(p.a.short) + '</button><span class="tip-t">' + esc(p.t) + '</span>' +
        '<button type="button" class="tip-n" id="tipNext" title="เคล็ดลับถัดไป">›</button>';
      $('#tip').classList.remove('swap'); void $('#tip').offsetWidth; $('#tip').classList.add('swap');
      $('#tipNext').onclick = () => { tipIdx++; show(); };
    };
    show();
    clearInterval(tipTimer); tipTimer = setInterval(() => { if (!document.hidden) { tipIdx++; show(); } }, 12000);
  }

  /* ---------------- UI wiring ---------------- */
  function openDrawer() {
    $('#drawer').classList.add('show'); S.logRead = Date.now(); save(); renderLog();
  }
  function setNet() {
    const on = navigator.onLine;
    $('#net').classList.toggle('off', !on);
    $('#net .txt').textContent = on ? 'ออนไลน์' : 'ออฟไลน์';
  }
  function greet() {
    const h = new Date().getHours();
    const g = h < 11 ? 'สวัสดีตอนเช้าครับ' : h < 16 ? 'สวัสดีตอนบ่ายครับ' : h < 19 ? 'สวัสดีตอนเย็นครับ' : 'สวัสดีครับ ทำงานดึกอีกแล้วนะ';
    $('#greet').textContent = g + ' วันนี้จะใช้โปรแกรมไหนดี?';
  }
  function wire() {
    document.addEventListener('click', e => {
      const t = e.target.closest('[data-f],[data-launch],[data-tips],[data-off],[data-fav],[data-rate],[data-sheet],[data-delnote],[data-close]');
      if (!e.target.closest('#drawer,#btnLog')) $('#drawer').classList.remove('show');
      if (!t) return;
      if (t.dataset.close) { closeDlg('#' + t.dataset.close); return; }
      if (t.dataset.rate) {
        const [id, n] = t.dataset.rate.split(':');
        S.rating[id] = S.rating[id] === +n ? 0 : +n; if (!S.rating[id]) delete S.rating[id];
        save(); renderAll(); if (sheetId === id) openSheet(id);
        return;
      }
      if (t.dataset.sheet) { if ($('#statsDlg').open) closeDlg('#statsDlg'); openSheet(t.dataset.sheet); return; }
      if (t.dataset.delnote && sheetId) {
        if (!confirm('ลบความคิดเห็นนี้?')) return;
        (S.notes[sheetId] || []).splice(+t.dataset.delnote, 1); save(); renderAll(); openSheet(sheetId); return;
      }
      if (t.dataset.f) { filter = t.dataset.f; renderAll(); return; }
      if (t.dataset.launch) { if ($('#sheet').open) closeDlg('#sheet'); launch(t.dataset.launch, e); return; }
      if (t.dataset.tips) { const el = document.getElementById('tips-' + t.dataset.tips); el && el.classList.toggle('show'); return; }
      if (t.dataset.off) { saveOffline(APPS.find(a => a.id === t.dataset.off)); return; }
      if (t.dataset.fav) {
        const id = t.dataset.fav;
        S.fav = S.fav.includes(id) ? S.fav.filter(x => x !== id) : S.fav.concat(id);
        save(); renderAll();
      }
    });
    $('#q').addEventListener('input', e => { query = e.target.value.trim(); renderAll(); });
    document.addEventListener('keydown', e => {
      if (e.key === '/' && document.activeElement !== $('#q')) { e.preventDefault(); $('#q').focus(); }
      if (e.key === 'Escape') { $('#drawer').classList.remove('show'); if (document.activeElement === $('#q')) { $('#q').value = ''; query = ''; renderAll(); } }
    });
    $('#btnCheck').onclick = () => checkAll(true);
    $('#btnStats').onclick = openStats;
    $('#sheet').addEventListener('close', () => { sheetId = null; });
    ['#sheet', '#statsDlg'].forEach(sel => $(sel).addEventListener('click', e => { if (e.target === $(sel)) closeDlg(sel); }));   // click backdrop
    $('#btnLog').onclick = () => $('#drawer').classList.contains('show') ? $('#drawer').classList.remove('show') : openDrawer();
    $('#btnTheme').onclick = () => {
      const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = t; try { localStorage.setItem('bobo.hub.theme', t); } catch (e) {}
    };
    let deferred = null;
    window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('#btnInstall').hidden = false; });
    $('#btnInstall').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('#btnInstall').hidden = true; };
    window.addEventListener('online', () => { setNet(); checkAll(false); });
    window.addEventListener('offline', setNet);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - S.lastCheck > STALE_MS) checkAll(false); });
    setInterval(() => checkAll(false), CHECK_EVERY_MS);
  }

  async function loadCatalogue() {
    let data = null;
    try { data = JSON.parse((await fetchText('apps.json', 8000)).text); }
    catch (e) { try { const r = await caches.match(abs('apps.json')); if (r) data = await r.json(); } catch (e2) {} }
    if (!data && window.BOBO_APPS) data = window.BOBO_APPS;   // single-file build (Drive / file://)
    if (!data) { $('#sections').innerHTML = '<div class="empty">โหลดรายการโปรแกรมไม่สำเร็จ ลองต่อเน็ตแล้วเปิดใหม่อีกครั้ง</div>'; return false; }
    CATS = data.categories; APPS = data.apps;
    return true;
  }

  async function start() {
    $('#hubVer').textContent = 'v' + HUB_VERSION;
    greet(); setNet(); wire();
    if (await loadCatalogue()) { renderAll(); renderTip(); checkAll(false); }
    registerSW();
  }
  // expose a tiny API for tests / console
  window.BoboHub = { version: HUB_VERSION, state: S, checkAll, saveOffline: id => saveOffline(APPS.find(a => a.id === id)), apps: () => APPS };
  start();
})();
