/* ==========================================================================
 * Bobo Hub — fx.js  (presentation only: motion, sticky header, scroll UX)
 * Kept apart from hub.js (data + logic). Nothing here changes app data.
 *  - Sticky glass header that shrinks after scrolling + reading-progress bar
 *  - Sticky category bar under the header, "you are here" highlight (scrollspy)
 *  - Cards fade/slide in as they scroll into view (staggered)
 *  - 3D tilt + spotlight that follows the pointer (mouse/trackpad only)
 *  - Count-up numbers in the hero stats
 *  - Back-to-top button with a progress ring
 * Respects prefers-reduced-motion: all motion is skipped, layout stays the same.
 * ========================================================================== */
(function () {
  'use strict';
  const root = document.documentElement;
  const $ = s => document.querySelector(s);
  const reduce = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = () => window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches;

  /* ---------- header height -> CSS var (sticky chip bar sits right under it) ---------- */
  const top = $('.top');
  function measure() { if (top) root.style.setProperty('--hh', top.offsetHeight + 'px'); }
  /* v1.1.2: re-measure whenever the header's real size changes (compact transition ends),
     so the sticky chip bar never leaves a strip of page content between them */
  function watchHeader() {
    if (!top) return;
    if ('ResizeObserver' in window) new ResizeObserver(measure).observe(top);
    top.addEventListener('transitionend', measure);
  }

  /* ---------- scroll: compact header, progress, back-to-top, chip bar shadow ---------- */
  let ticking = false;
  function onScroll() {
    if (ticking) return; ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const y = window.scrollY || root.scrollTop;
      const max = Math.max(1, root.scrollHeight - innerHeight);
      const p = Math.min(1, Math.max(0, y / max));
      root.style.setProperty('--p', p.toFixed(4));
      if (top) {
        const was = top.classList.contains('scrolled');
        const now = y > 24;
        if (was !== now) { top.classList.toggle('scrolled', now); setTimeout(measure, 260); }
      }
      const toTop = $('#toTop');
      if (toTop) toTop.classList.toggle('show', y > 600);
      const bar = $('.chipbar');
      if (bar) bar.classList.toggle('stuck', bar.getBoundingClientRect().top <= (top ? top.offsetHeight : 0) + 1);
    });
  }

  /* ---------- reveal on scroll ---------- */
  let io = null, firstDone = false;
  function reveal() {
    const items = document.querySelectorAll('.card:not(.in), .rc:not(.in), .sec-h:not(.in)');
    if (reduce() || !('IntersectionObserver' in window)) { items.forEach(el => el.classList.add('in')); return; }
    if (!io) io = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }), { rootMargin: '0px 0px -6% 0px', threshold: 0.06 });
    items.forEach(el => {
      // re-renders (star, offline save…): what is already on screen just stays, no replay
      if (firstDone && el.getBoundingClientRect().top < innerHeight) { el.classList.add('in'); return; }
      const grid = el.parentElement; const i = grid ? Array.prototype.indexOf.call(grid.children, el) : 0;
      el.style.setProperty('--d', Math.min(i, 8) * 55 + 'ms');
      el.classList.add('reveal'); io.observe(el);
    });
    firstDone = true;
  }

  /* ---------- tilt + spotlight (mouse only) ---------- */
  function tilt() {
    if (reduce() || !finePointer()) return;
    document.querySelectorAll('.card:not(.soon):not([data-tilt])').forEach(c => {
      c.dataset.tilt = '1';
      c.addEventListener('pointermove', e => {
        const r = c.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
        c.style.setProperty('--mx', (x * 100).toFixed(1) + '%');
        c.style.setProperty('--my', (y * 100).toFixed(1) + '%');
        c.style.setProperty('--rx', ((0.5 - y) * 6).toFixed(2) + 'deg');
        c.style.setProperty('--ry', ((x - 0.5) * 8).toFixed(2) + 'deg');
        c.classList.add('tilting');
      });
      c.addEventListener('pointerleave', () => { c.classList.remove('tilting'); c.style.removeProperty('--rx'); c.style.removeProperty('--ry'); });
    });
  }

  /* ---------- count-up numbers in the hero stats ---------- */
  const shown = {};   // stat label -> value already shown (animate only when it changes)
  function countUp() {
    document.querySelectorAll('.stat').forEach(st => {
      const b = st.querySelector('b'); if (!b) return;
      const m = /^(\d+)(\/(\d+))?$/.exec(b.textContent.trim());
      if (!m) return;
      const key = b.textContent.trim(), label = st.textContent.replace(key, '').trim();
      if (shown[label] === key) return; shown[label] = key;
      if (reduce()) return;
      const a = +m[1], tot = m[3];
      if (a === 0) return;
      const t0 = performance.now(), dur = 700;
      // rAF timestamps can be a little earlier than t0, so clamp k to 0..1 (v1.1.0 fix: "-1/4" seen live)
      (function step(t) {
        const k = Math.max(0, Math.min(1, (t - t0) / dur)), e = 1 - Math.pow(1 - k, 3);
        b.textContent = Math.round(a * e) + (tot ? '/' + tot : '');
        if (k < 1) requestAnimationFrame(step); else b.textContent = key;
      })(t0);
      setTimeout(() => { b.textContent = key; }, dur + 150);   // background tabs pause rAF: always land on the real value
    });
  }

  /* ---------- scrollspy: highlight the category chip of the section in view ---------- */
  let spy = null;
  function scrollspy() {
    if (spy) spy.disconnect();
    if (!('IntersectionObserver' in window)) return;
    const secs = document.querySelectorAll('#sections .sec[id^="cat-"]');
    if (!secs.length) return;
    spy = new IntersectionObserver(es => es.forEach(e => {
      if (!e.isIntersecting) return;
      const id = e.target.id.slice(4);
      document.querySelectorAll('.chip').forEach(c => c.classList.toggle('spy', c.dataset.f === id));
    }), { rootMargin: '-35% 0px -55% 0px' });
    secs.forEach(s => spy.observe(s));
  }

  /* ---------- category chip: after filtering, bring the list into view under the bar ---------- */
  function onChip(e) {
    const c = e.target.closest('.chip');
    if (!c) return;
    const anchor = $('#chips');
    setTimeout(() => {
      if (!anchor) return;
      const y = anchor.getBoundingClientRect().top + window.scrollY - (top ? top.offsetHeight : 0) - 6;
      if (window.scrollY > y) window.scrollTo({ top: y, behavior: reduce() ? 'auto' : 'smooth' });
    }, 30);
  }

  function afterRender() { reveal(); tilt(); countUp(); scrollspy(); measure(); onScroll(); }

  function init() {
    measure(); watchHeader(); onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', () => { measure(); onScroll(); });
    document.addEventListener('click', onChip);
    const toTop = $('#toTop');
    if (toTop) toTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: reduce() ? 'auto' : 'smooth' }));
    document.addEventListener('bobo:rendered', afterRender);
    afterRender();
    root.classList.add('fx-ready');
  }
  window.BoboFx = { afterRender };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
