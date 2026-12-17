/* Bobo Site Web test: NODE_PATH=<jsdom> node tests/site-test.js apps/site/index.html (NODE_PATH ต้องมี jsdom) */
'use strict';
const fs = require('fs'); const { JSDOM } = require('jsdom');
let pass = 0, fail = 0; const t = (n, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', n, i === undefined ? '' : i); } };
const html = fs.readFileSync(process.argv[2], 'utf8');
const errors = [];
const dom = new JSDOM(html, { url: 'https://example.test/-1/apps/site/', runScripts: 'dangerously', pretendToBeVisual: true,
  beforeParse(w) { w.print = () => { w.__printed = (w.__printed || 0) + 1; }; w.confirm = () => true; w.prompt = () => 'เสริมลูกปูนให้ได้ 4 cm แล้ว';
    w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {}; w.HTMLAnchorElement.prototype.click = function () { w.__dl = this.download; };
    w.addEventListener('error', e => errors.push(e.message)); } });
const w = dom.window, d = w.document, $ = s => d.querySelector(s), $$ = s => [...d.querySelectorAll(s)];
const click = e => e.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
const C = w.BoboSiteCore, A = w.BoboSiteWeb;
const out = id => ($('#' + id + ' pre') || {}).textContent || '';
const EXA = [{ id: 'A', dur: 3 }, { id: 'B', dur: 5, pred: ['A'] }, { id: 'C', dur: 4, pred: ['B'] }, { id: 'D', dur: 2, pred: ['B'] }, { id: 'E', dur: 6, pred: ['C', 'D'] }];
// --- engine (ค่าเดียวกับตัวอย่างในคู่มือ) ---
const acc = C.concreteAcceptance(240, [255, 248, 236, 229]);
t('acc lowLim 205', /= 205 ksc/.test(acc.report)); t('acc avg 246.3', /246\.3 ≥ 240/.test(acc.report)); t('acc avg 237.7 fail', /237\.7 < 240/.test(acc.report)); t('acc fail', acc.pass === false);
const cp = C.cpm(EXA);
t('cpm 18 days', cp.duration === 18); t('cpm critical', cp.critical.join() === 'A,B,C,E', cp.critical); t('cpm D TF 2', cp.rows.find(r => r.id === 'D').tf === 2);
t('cpm dates', /2027-01-04 ถึง 2027-01-21/.test(C.formatCpm(EXA, '2027-01-04').report));
t('tolerances', C.coverTolCm(50) === 1.3 && C.slumpTolCm(10) === 2.5 && C.sampleSets(42, 180) === 1);
t('cpm loop error', (() => { try { C.cpm([{ id: 'A', dur: 1, pred: ['B'] }, { id: 'B', dur: 1, pred: ['A'] }]); return false; } catch (e) { return /วน/.test(e.message); } })());
setTimeout(() => {
  try {
    t('version meta', A.version === 'v1.0.1-web'); t('ver label', $('#ver').textContent === '1.0.1', $('#ver').textContent);
    t('7 tabs', $$('.tabs button').length === 7); t('daily shown first', !$('#tab-daily').hidden && $('#tab-help').hidden);
    $('#proj').value = 'อาคาร 3 ชั้น ทดสอบ'; $('#proj').dispatchEvent(new w.Event('change')); t('project saved', A.state().project === 'อาคาร 3 ชั้น ทดสอบ');
    // daily
    click($('[data-ex="daily"]')); click($('#dSave'));
    t('daily report', /ช่างเหล็ก 8 \+ ช่างไม้ 6 \+ กรรมกร 10 = 24 คน/.test(out('dOut')), out('dOut'));
    t('daily has project', /อาคาร 3 ชั้น ทดสอบ/.test(out('dOut')));
    t('daily saved', A.state().reports.length === 1 && $$('#dList li').length === 1);
    click($('#dSave')); t('same date replaces', A.state().reports.length === 1);
    $('#dDate').value = ''; click($('#dMake')); t('daily missing date', /ใส่วันที่/.test(out('dOut')));
    click($$('#dList button')[0]); t('reopen fills date', /^\d{4}-\d{2}-\d{2}$/.test($('#dDate').value));
    t('copy + print buttons', $$('#dOut .outbar button').length === 2);
    click($$('#dOut .outbar button')[1]); t('print called', w.__printed === 1 && /อาคาร 3 ชั้น/.test($('#printArea').textContent));
    // checklist rebar example
    A.go('check'); click($('[data-ex="check"]')); click($('#cRun'));
    const ck = out('cOut');
    t('rebar lim 2.7', /4 − 1\.3 = 2\.7 cm/.test(ck), ck); t('spacing 3 fail', /\|23\.5 − 20\| = 3\.5 > 2\.5 cm → ❌/.test(ck)); t('smin 2.7', /= 2\.7 cm/.test(ck));
    t('rebar 2 fails', /ไม่ผ่าน 2 รายการ/.test(ck), ck.split('\n').slice(-1)[0]); t('fail style', $('#cOut').classList.contains('fail'));
    t('ncr button shown', !$('#cNcr').hidden); click($('#cNcr')); t('ncr prefilled', /ไม่ผ่าน/.test($('#nTitle').value) && !$('#tab-ncr').hidden);
    // formwork + concrete
    A.go('check'); $('#cKind').value = 'formwork'; $('#cKind').dispatchEvent(new w.Event('change'));
    t('formwork fields', !!$('#cDimSpec') && $$('#cTicks li').length === 7);
    $('#cDimSpec').value = '30'; $('#cDimMeas').value = '30.5, 29.6'; $('#cH').value = '3'; $('#cPlumb').value = '0.4, 0.7'; click($('#cRun'));
    t('formwork tol', /29\.4 – 31 cm/.test(out('cOut')) && /ใช้ 0\.6 cm/.test(out('cOut')) && /\|0\.7\| > 0\.6/.test(out('cOut')), out('cOut'));
    $('#cKind').value = 'concrete'; $('#cKind').dispatchEvent(new w.Event('change'));
    $('#cSlSpec').value = '10'; $('#cSlMeas').value = '9, 11.5, 12'; $('#cMin').value = '45, 70, 95'; $('#cTemp').value = '32, 33, 34'; $('#cVol').value = '42'; $('#cArea').value = '180'; click($('#cRun'));
    t('concrete 95 min fail', /95 > 90 นาที → ❌/.test(out('cOut')) && /7\.5 – 12\.5 cm/.test(out('cOut')) && /= 1 ชุด/.test(out('cOut')), out('cOut'));
    // acceptance
    A.go('accept'); click($('[data-ex="accept"]')); click($('#aRun')); t('acceptance form', /237\.7 < 240/.test(out('aOut')) && $('#aOut').classList.contains('fail'));
    $('#aTests').value = ''; click($('#aRun')); t('acceptance empty error', /ต้องมี fc/.test(out('aOut')));
    // NCR
    A.go('ncr'); $('#nTitle').value = ''; click($('#nRun')); t('ncr needs title', /หัวข้อ/.test(out('nOut')));
    click($('[data-ex="ncr"]')); click($('#nRun'));
    t('ncr 001', /NCR-001 ระยะหุ้มเหล็กคานต่ำกว่าเกณฑ์ \[🟠 major\]/.test(out('nOut')), out('nOut'));
    $('#nTitle').value = 'แบบหล่อเสารั่ว'; $('#nDue').value = '2020-01-01'; click($('#nRun'));
    t('ncr 002 overdue', A.state().ncrs.length === 2 && /NCR-002/.test(out('nOut')) && /เกินกำหนด/.test(out('nOut')));
    t('ncr list open 2', $$('#nList li').length === 2 && /ค้าง 2 · เกินกำหนด 1/.test($('#nCount').textContent), $('#nCount').textContent);
    click($$('#nList button').find(b => /ปิด NCR/.test(b.textContent)));
    t('ncr closed', A.state().ncrs.filter(n => n.status === 'closed').length === 1 && $$('#nList li').length === 1);
    $('#nFilter').value = 'closed'; $('#nFilter').dispatchEvent(new w.Event('change')); t('closed filter', /ปิดแล้ว .*เสริมลูกปูน/.test($('#nList').textContent), $('#nList').textContent);
    // CPM
    A.go('cpm'); click($('[data-ex="cpm"]')); click($('#pRun'));
    t('cpm form', /A → B → C → E/.test(out('pOut')) && /ระยะเวลาโครงการ 18 วัน \(2027-01-04 ถึง 2027-01-21\)/.test(out('pOut')), out('pOut'));
    t('gantt 5 rows', $$('#pGantt .gr').length === 5 && $$('#pGantt .gb.crit').length === 4);
    $$('#pRows input[data-k="pred"]')[0].value = 'E'; click($('#pRun')); t('cpm loop shown', /วน/.test(out('pOut')) && $$('#pGantt .gr').length === 0);
    // weekly
    A.go('week'); click($('#wRun'));
    t('weekly', /รายงานประจำวัน 1 วัน/.test(out('wOut')) && /24 คน·วัน/.test(out('wOut')) && /NCR: เปิดใหม่สัปดาห์นี้ 2 ; ค้างทั้งหมด 1/.test(out('wOut')), out('wOut'));
    // persistence + backup
    t('localStorage saved', JSON.parse(w.localStorage.getItem('bobo-site-web:v1')).ncrs.length === 2);
    click($('#bkExport')); t('backup download', /^bobo-site-web_\d{4}-\d{2}-\d{2}\.json$/.test(w.__dl || ''), w.__dl);
    // help
    A.go('help'); t('help examples', $$('#tab-help h3').length === 4 && /237\.7/.test($('#tab-help').textContent));
    // XSS: user text shown as text only
    A.go('ncr'); $('#nTitle').value = '<img src=x onerror=alert(1)>'; click($('#nRun')); t('no html injection', !$('#nList img') && !$('#nOut img'));
    t('hash routing', /#ncr$/.test(w.location.href));
    t('no page errors', errors.length === 0, errors);
  } catch (e) { fail++; console.log('EXC', e.stack); }
  console.log('Bobo Site Web tests: ' + pass + ' pass, ' + fail + ' fail'); process.exit(fail ? 1 : 0);
}, 50);
