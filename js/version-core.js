/* ==========================================================================
 * Bobo Hub — version-core.js
 * Pure logic (no DOM): parse/compare versions, pull a version out of an
 * app's page or manifest, and decide whether an app has a new update.
 * Works in the browser (window.BoboVersion) and in Node (module.exports)
 * so the same code is unit-tested in tests/run-tests.js.
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BoboVersion = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** "v2.13.4" | "2.13" | "5.9" -> [2,13,4] ; returns null when not a version */
  function parseVersion(v) {
    if (v == null) return null;
    const m = String(v).trim().match(/^v?(\d+(?:\.\d+){0,3})/i);
    if (!m) return null;
    return m[1].split('.').map(n => parseInt(n, 10));
  }

  /** Compare two versions. Returns 1 (a>b), -1 (a<b), 0 (equal), null (cannot compare). */
  function compareVersions(a, b) {
    const pa = parseVersion(a), pb = parseVersion(b);
    if (!pa || !pb) return null;
    const n = Math.max(pa.length, pb.length);
    for (let i = 0; i < n; i++) {
      const x = pa[i] || 0, y = pb[i] || 0;
      if (x > y) return 1;
      if (x < y) return -1;
    }
    return 0;
  }

  /** Normalise to "2.13.4" (no leading v). */
  function cleanVersion(v) {
    const p = parseVersion(v);
    return p ? p.join('.') : null;
  }

  /**
   * Find a version in a page's HTML.
   * Order: explicit regex from apps.json -> <meta name="app-version"> -> version in <title>.
   */
  function versionFromHtml(html, pattern) {
    if (!html) return null;
    if (pattern) {
      try {
        const m = html.match(new RegExp(pattern));
        if (m && m[1]) return cleanVersion(m[1]);
      } catch (e) { /* bad pattern: fall through */ }
    }
    const meta = html.match(/<meta[^>]+name=["']app-version["'][^>]*content=["']([^"']+)["']/i) ||
                 html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*name=["']app-version["']/i);
    if (meta) return cleanVersion(meta[1]);
    const title = html.match(/<title>([^<]*)<\/title>/i);
    if (title) {
      const t = title[1].match(/\bv(\d+(?:\.\d+){1,3})\b/i);
      if (t) return cleanVersion(t[1]);
    }
    return null;
  }

  /** Version field from a web-app manifest (JSON text or object). */
  function versionFromManifest(json, field) {
    try {
      const o = typeof json === 'string' ? JSON.parse(json) : json;
      const v = o && o[field || 'version'];
      return v ? cleanVersion(v) : null;
    } catch (e) { return null; }
  }

  /** Small, fast, stable fingerprint of a text (FNV-1a 32-bit, hex). */
  function fingerprint(text) {
    let h = 0x811c9dc5;
    const s = String(text || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ('0000000' + h.toString(16)).slice(-8);
  }

  /**
   * Decide what changed between what the user last saw and what was detected now.
   * seen / now = { version: "2.13.4"|null, hash: "ab12cd34"|null }
   * Returns { isNew: bool, kind: 'first'|'version'|'content'|'same' }
   */
  function diffState(seen, now) {
    if (!now || (!now.version && !now.hash)) return { isNew: false, kind: 'same' };
    if (!seen || (!seen.version && !seen.hash)) return { isNew: false, kind: 'first' };
    if (now.version && seen.version) {
      const c = compareVersions(now.version, seen.version);
      if (c === 1) return { isNew: true, kind: 'version' };
      if (c === 0) {
        // same number: only call it new if the page itself changed AND we have no number change
        return { isNew: false, kind: 'same' };
      }
      return { isNew: false, kind: 'same' }; // rolled back -> not "new"
    }
    if (now.hash && seen.hash && now.hash !== seen.hash) return { isNew: true, kind: 'content' };
    return { isNew: false, kind: 'same' };
  }

  /** Thai short date from an HTTP date / ISO string: "16 ธ.ค. 2569" */
  function thaiDate(d) {
    const dt = d instanceof Date ? d : new Date(d);
    if (isNaN(dt)) return '';
    const m = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
    return dt.getDate() + ' ' + m[dt.getMonth()] + ' ' + (dt.getFullYear() + 543);
  }

  /** Find local assets (same folder) and allow-listed CDN assets referenced by an app's HTML. */
  const CDN_HOSTS = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'unpkg.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'esm.sh'];
  function assetsFromHtml(html) {
    const local = new Set(), cdn = new Set();
    const re = /<(?:script|link|img)\b[^>]*?\b(?:src|href)=["']([^"'#?]+(?:\?[^"'#]*)?)["']/gi;
    let m;
    while ((m = re.exec(html || ''))) {
      const u = m[1];
      if (u.includes('${') || u.includes("'+") || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('mailto:')) continue;
      if (/^https?:\/\//i.test(u)) {
        try { if (CDN_HOSTS.includes(new URL(u).hostname)) cdn.add(u); } catch (e) {}
      } else if (!u.startsWith('/') && !u.startsWith('..') && !/^[a-z]+:/i.test(u)) {
        if (/\.(js|css|json|webmanifest|png|svg|jpg|jpeg|webp|ico|woff2?)$/i.test(u.split('?')[0])) local.add(u);
      }
    }
    return { local: [...local], cdn: [...cdn] };
  }

  return { parseVersion, compareVersions, cleanVersion, versionFromHtml, versionFromManifest,
           fingerprint, diffState, thaiDate, assetsFromHtml, CDN_HOSTS };
});
