/* Bobo Hub DOM test (jsdom): node tests/dom-test.js <path-to-node_modules-with-jsdom>
 * Loads index.html with the real scripts and clicks through the v1.1.0 features. */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const { JSDOM } = require(path.join(process.argv[2] || '', 'jsdom'));
let pass = 0, fail = 0;
const t = (n, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', n, i === undefined ? '' : i); } };
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/<script src="([^"?]+)[^"]*"><\/script>/g, (m, f) => '<script>' + fs.readFileSync(path.join(ROOT, f), 'utf8') + '</script>');
const files = { 'apps.json': fs.readFileSync(path.join(ROOT, 'apps.json'), 'utf8'), 'version.json': fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8') };
const dom = new JSDOM(html, { url: 'https://example.test/-1/', runScripts: 'dangerously', pretendToBeVisual: true,
  beforeParse(w) {
    w.matchMedia = q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
    w.fetch = async u => { const k = String(u).split('/').pop().split('?')[0]; const body = files[k] || '<html><title>x v1.0</title></html>';
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => body, json: async () => JSON.parse(body), clone() { return this; } }; };
    w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new w.Event('close')); };
    w.confirm = () => true; w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {};
    w.HTMLAnchorElement.prototype.click = function () { w.__downloaded = this.download; };
  } });
const w = dom.window, d = w.document, $ = s => d.querySelector(s);
const click = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
setTimeout(() => {
  try {
    const cards = d.querySelectorAll('.card');
    t('cards rendered', cards.length >= 4, cards.length);
    t('fx ready', d.documentElement.classList.contains('fx-ready'));
    t('cards visible without IntersectionObserver', [...cards].every(c => c.classList.contains('in')));
    t('sticky chip bar', !!$('.chipbar #chips'));
    // count-up must never show a negative or wrong final value
    setTimeout(() => t('hero stats never negative', [...d.querySelectorAll('.stat b')].every(b => !/^-/.test(b.textContent.trim())), [...d.querySelectorAll('.stat b')].map(b => b.textContent)), 50);
    t('progress bar + back-to-top', !!$('.progress span') && !!$('#toTop'));
    t('tip of the moment', /เคล็ดลับ/.test($('#tip').textContent));
    const live = $('.card:not(.soon)'); const id = live.dataset.id;
    // stars
    click(live.querySelector('[data-rate$=":4"]'));
    t('rating saved', w.BoboHub.state.rating[id] === 4);
    t('4 stars lit', d.querySelectorAll('.card[data-id="' + id + '"] .star.on').length === 4);
    click(d.querySelector('.card[data-id="' + id + '"] [data-rate$=":4"]'));
    t('same star again clears', !w.BoboHub.state.rating[id]);
    click(d.querySelector('.card[data-id="' + id + '"] [data-rate$=":5"]'));
    // usage log
    const go = d.querySelector('.card[data-id="' + id + '"] .go');
    go.addEventListener('click', e => e.preventDefault());
    click(go); click(d.querySelector('.card[data-id="' + id + '"] .go'));
    const u = w.BoboHub.state.usage[id];
    t('usage counted twice', u && u.n === 2, u);
    t('usage per day', u && Object.values(u.days).reduce((a, b) => a + b, 0) === 2);
    setTimeout(() => t('card shows count after launch', /เปิดแล้ว 2 ครั้ง/.test(d.querySelector('.card[data-id="' + id + '"] .uses').textContent)), 300);
    // sheet + comment (with HTML that must be escaped)
    click(d.querySelector('.card[data-id="' + id + '"] [data-sheet]'));
    t('sheet opens', $('#sheet').hasAttribute('open'));
    t('sheet shows guide', $('#sheetBody .sh-tips') !== null);
    $('#cmText').value = 'ทดสอบ <img src=x onerror=alert(1)> ผลตรงกับคำนวณมือ';
    $('#cmForm').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    t('comment saved', (w.BoboHub.state.notes[id] || []).length === 1);
    t('comment escaped', !$('#sheetBody .cm-list img') && /&lt;img/.test($('#sheetBody .cm-list').innerHTML));
    t('comment count on card', /1/.test(d.querySelector('.card[data-id="' + id + '"] .cm i').textContent));
    click($('#sheetBody [data-delnote]'));
    t('comment deleted', (w.BoboHub.state.notes[id] || []).length === 0);
    click($('[data-close="sheet"]'));
    t('sheet closes', !$('#sheet').hasAttribute('open'));
    // stats + export
    click($('#btnStats'));
    t('stats opens', $('#statsDlg').hasAttribute('open'));
    t('stats ranks used app first', $('#statsBody .rank li [data-sheet]').dataset.sheet === id);
    click($('#btnExport'));
    t('export file', /^bobo-suite-usage-\d{4}-\d\d-\d\d\.json$/.test(w.__downloaded || ''), w.__downloaded);
    // persisted
    const saved = JSON.parse(w.localStorage.getItem('bobo.hub.state'));
    t('persisted to localStorage', saved.usage[id].n === 2 && saved.rating[id] === 5);
    // scroll -> compact header
    Object.defineProperty(w, 'scrollY', { value: 900, configurable: true });
    w.dispatchEvent(new w.Event('scroll'));
    setTimeout(() => {
      t('header compacts on scroll', $('.top').classList.contains('scrolled'));
      t('drive card shows latest Drive file date', /ไฟล์ล่าสุดใน Drive/.test((d.querySelector('[data-id="permit"]') || d.body).textContent));
      // v1.2.0: the 5 programs hosted in the hub open from their icon (apps/<id>/)
      for (const k of ['rcdc', 'steel', 'warehouse', 'detailing', 'bolt', 'rcslender', 'sdweb']) {
        const card = d.querySelector('[data-id="' + k + '"]');
        const a = card && card.querySelector('a[href]');
        t('hosted card opens apps/' + k + '/', !!a && a.getAttribute('href').endsWith('apps/' + k + '/'), a && a.getAttribute('href'));
      }
      t('back-to-top shows', $('#toTop').classList.contains('show'));
      d.documentElement.style.setProperty('--hh', '999px');
      $('.top').dispatchEvent(new w.Event('transitionend'));
      t('header transitionend re-measures --hh', d.documentElement.style.getPropertyValue('--hh') !== '999px');
      console.log(`\nBobo Hub DOM tests: ${pass} PASS, ${fail} FAIL`); process.exit(fail ? 1 : 0);
    }, 450);
  } catch (e) { console.log('ERROR', e.stack); process.exit(1); }
}, 600);
