/* =====================================================================
 * ui.js — input forms, drawings, P-M plots, step-by-step report and
 * Autodesign dialog. All engineering math lives in engine.js (window.RCC).
 * This file only converts units for display (kg→t, kg-cm→t-m) and renders.
 * ===================================================================== */
{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f = (x, d = 2) => (x != null && Math.abs(x) < 0.5 * 10 ** -d) ? (0).toFixed(d) : (x === Infinity || x === -Infinity) ? '∞' : (x == null || isNaN(x)) ? '–' : Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const T = kg => kg / 1000, TM = kgcm => kgcm / 1e5;   // kg → t ; kg-cm → t-m
const DB = [[1.2, 'DB12'], [1.6, 'DB16'], [2.0, 'DB20'], [2.5, 'DB25'], [2.8, 'DB28'], [3.2, 'DB32']];

/* ---------------- default model = book v2 example ---------------- */
const beams3 = (on, hs, wD) => hs.map((h, i) => ({ on, b: 20, h, wD: wD[i], wL: 0 }));
const perim = (nX, nY, d1, d2 = d1, d3 = d1) => ({ type: 'perim', nX, nY, dbc: d1, dbx: d2, dby: d3, list: '' });
const BOOK = () => ({
  ver: 2, code: 'ACI318-19', windService: true,
  mat: { fc: 240, fy: 4000, Es: 2.04e6, gc: 2400 },
  storeys: [3.5, 3.5, 2.0],
  grid: { x: [6, 6], y: [] },
  framesX: [{ grid: 0, colSelfWt: true, beams: beams3(true, [60, 50, 50], [0.36, 0.36, 0.12]), W: [0, 0, 0], E: [0, 0, 0], wcol: { W: 0.36, E: 0, line: 1 },
    nodal: [{ line: 1, level: 3, case: 'D', Fx: 0, Fy: 2 }, { line: 1, level: 3, case: 'L', Fx: 0, Fy: 5 }] }],
  framesY: [{ grid: 1, colSelfWt: false, beams: beams3(false, [50, 50, 50], [0, 0, 0]), W: [0, 0, 0], E: [0, 0, 0], wcol: { W: 0.36, E: 0, line: 0 }, nodal: [] }],
  col: { cx: 30, cy: 30 },
  columns: [
    { name: 'C1', i: 1, j: 0, cx: 30, cy: 70, dt: 1.0, cover: 4.0, rebar: perim(3, 3, 2.0) },
    { name: 'C2', i: 0, j: 0, cx: 30, cy: 30, dt: 1.0, cover: 4.0, rebar: perim(2, 2, 2.0) }],
  combos: null,
  price: { conc: 2800, steel: 28, form: 350 },
  auto: { mode: 'rebar', sizes: [1.6, 2.0, 2.5, 2.8], mixed: true, lockDb: false, lockN: false, nmin: 2, nmax: 6, cxMin: 25, cxMax: 60, cyMin: 25, cyMax: 100, step: 5, nOpt: 8 },
  opt: { psiBase: 1.0, kns: '1', dsMethod: 'b', EI: 'a', alpha: 1.15, modCol: 0.70, modBeam: 0.35, biax: 'contour', smax: 30 }
});
/* convert a v1.0 model (one X frame + one Y frame + one design column) */
function migrate(o) {
  if (!o || o.ver === 2) return o;
  if (!o.frames) return null;
  const d = o.design, b = BOOK();
  return Object.assign(b, { code: o.code, windService: o.windService, mat: o.mat, storeys: o.storeys, combos: o.combos, opt: Object.assign(b.opt, o.opt), col: o.col,
    grid: { x: o.frames.X.spans, y: o.frames.Y.spans },
    framesX: [Object.assign({ grid: d.lineY }, o.frames.X)], framesY: [Object.assign({ grid: d.lineX }, o.frames.Y)],
    columns: [{ name: 'C1', i: d.lineX, j: d.lineY, cx: d.cx, cy: d.cy, dt: d.dt, cover: d.cover, rebar: perim(d.nX, d.nY, d.db) }] });
}
let M;
try { M = JSON.parse(localStorage.getItem('rcc-model-v2')) || migrate(JSON.parse(localStorage.getItem('rcc-model-v1'))) || BOOK(); } catch (e) { M = BOOK(); }
let autoTxt = '', RUN = null, R = null, tab = 'col', sel = null, selCol = 0, selFr = { d: 'X', k: 0 }, AUTO = null;

/* ---------------- path helpers for data binding ---------------- */
const getP = p => p.split('.').reduce((o, k) => o == null ? o : o[k], M);
const setP = (p, v) => { const ks = p.split('.'), last = ks.pop(); ks.reduce((o, k) => o[k], M)[last] = v; };
const num = (p, lab, sc = 1, step = 'any') => `<label>${lab}<input type="number" step="${step}" data-p="${p}" data-sc="${sc}" value="${+(getP(p) * sc).toFixed(4)}"></label>`;
const ck = (p, lab) => `<label class="ck"><input type="checkbox" data-p="${p}" data-t="b" ${getP(p) ? 'checked' : ''}> ${lab}</label>`;
const sl = (p, lab, opts) => `<label>${lab}<select data-p="${p}" data-t="s">${opts.map(([v, t]) => `<option value="${v}" ${String(getP(p)) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const cell = (p, sc = 1) => `<input type="number" step="any" data-p="${p}" data-sc="${sc}" value="${+(getP(p) * sc).toFixed(4)}">`;
const gl = d => Array.from({ length: (d === 'X' ? M.grid.x : M.grid.y).length + 1 }, (_, i) => [i, `${d === 'X' ? 'x' : 'y'}${i}`]);
const frList = () => [...M.framesX.map((fr, k) => ({ d: 'X', k, fr })), ...M.framesY.map((fr, k) => ({ d: 'Y', k, fr }))];
const frName = (d, fr) => d === 'X' ? `Frame X @ y${fr.grid}` : `Frame Y @ x${fr.grid}`;
const newFrame = (d, grid) => ({ grid, colSelfWt: d === 'X', beams: M.storeys.map(() => ({ on: true, b: 20, h: 50, wD: 0, wL: 0 })), W: M.storeys.map(() => 0), E: M.storeys.map(() => 0), wcol: { W: 0, E: 0, line: 0 }, nodal: [] });

function sync() {                         // keep per-level arrays and indices consistent
  const n = M.storeys.length;
  [['X', M.framesX], ['Y', M.framesY]].forEach(([d, frs]) => frs.forEach(fr => {
    const nl = (d === 'X' ? M.grid.x : M.grid.y).length;
    while (fr.beams.length < n) fr.beams.push(Object.assign({}, fr.beams[fr.beams.length - 1] || { on: true, b: 20, h: 50, wD: 0, wL: 0 }));
    fr.beams.length = n;
    ['W', 'E'].forEach(k => { while (fr[k].length < n) fr[k].push(0); fr[k].length = n; });
    fr.nodal = fr.nodal.filter(q => q.level <= n && q.line <= nl);
    fr.wcol.line = Math.min(fr.wcol.line, nl);
  }));
  M.framesX = M.framesX.filter(fr => fr.grid <= M.grid.y.length);
  M.framesY = M.framesY.filter(fr => fr.grid <= M.grid.x.length);
  M.columns.forEach(c => { c.i = Math.min(c.i, M.grid.x.length); c.j = Math.min(c.j, M.grid.y.length); });
  selCol = Math.max(0, Math.min(selCol, M.columns.length - 1));
  const L = selFr.d === 'X' ? M.framesX : M.framesY; if (selFr.k >= L.length) selFr = M.framesX.length ? { d: 'X', k: 0 } : { d: 'Y', k: 0 };
}

/* ---------------- input tabs ---------------- */
const TABS = [['col', 'เสา/เหล็ก'], ['auto', 'Autodesign'], ['fr', 'Frames/น้ำหนัก'], ['mat', 'Grid/วัสดุ'], ['cmb', 'Load comb.'], ['opt', 'ตัวเลือก']];
function renderTabs() {
  $('tabs').innerHTML = TABS.map(([k, t]) => `<button role="tab" data-tab="${k}" aria-selected="${k === tab}">${t}</button>`).join('');
  const B = $('tabBody');
  if (tab === 'mat') B.innerHTML = `<h3>Grid (ม.)</h3>
    <label>ช่วงตามแกน X (ระหว่างแนว x0, x1, …)<input type="text" class="lst" data-l="grid.x" value="${M.grid.x.join(', ')}"></label>
    <label>ช่วงตามแกน Y (ระหว่างแนว y0, y1, …) — เว้นว่างได้<input type="text" class="lst" data-l="grid.y" value="${M.grid.y.join(', ')}"></label>
    <label>ความสูงชั้นจากล่างขึ้นบน<input type="text" class="lst" data-l="storeys" value="${M.storeys.join(', ')}"></label>
    <h3>วัสดุ</h3><div class="grid2">${num('mat.fc', "f'c (ksc)")}${num('mat.fy', 'fy (ksc)')}${num('mat.Es', 'Es (ksc)')}${num('mat.gc', 'γc (kg/m³)')}</div>
    <h3>เสาต้นที่ไม่ได้ออกแบบ (ใช้ใน frame)</h3><div class="grid2">${num('col.cx', 'cx (ซม.)')}${num('col.cy', 'cy (ซม.)')}</div>
    <h3>ราคา (ใช้จัดอันดับความประหยัด)</h3><div class="grid3">${num('price.conc', 'คอนกรีต ฿/ม³')}${num('price.steel', 'เหล็ก ฿/กก.')}${num('price.form', 'แบบหล่อ ฿/ม²')}</div>`;
  if (tab === 'fr') {
    const L = frList(), cur = (selFr.d === 'X' ? M.framesX : M.framesY)[selFr.k];
    let h = `<div class="chips">${L.map(o => `<button data-frsel="${o.d}.${o.k}" aria-pressed="${o.d === selFr.d && o.k === selFr.k}">${frName(o.d, o.fr)}</button>`).join('')}</div>
      <div class="bar"><label>เพิ่ม Frame X ที่แนว<select id="nfX">${gl('Y').map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label><button id="addFX">+ X</button>
      <label>เพิ่ม Frame Y ที่แนว<select id="nfY">${gl('X').map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label><button id="addFY">+ Y</button></div>
      <p class="note">Frame X @ y<i>j</i> = โครงข้อแข็งแนวแกน X ที่อยู่บนแนว y<i>j</i> (มีคานวิ่งตาม X). ไม่มีคานทิศไหน = เสาเป็น cantilever ทิศนั้น</p>`;
    if (cur) {
      const d = selFr.d, p = `frames${d}.${selFr.k}`, fr = cur, nl = (d === 'X' ? M.grid.x : M.grid.y).length;
      const lines = Array.from({ length: nl + 1 }, (_, i) => [i, `${d === 'X' ? 'x' : 'y'}${i}`]);
      h += `<h3>${frName(d, fr)} <button id="delF" style="min-height:34px">ลบ frame นี้</button></h3>
      ${ck(p + '.colSelfWt', 'รวมน้ำหนักเสาใน frame นี้ (เปิดแค่ทิศเดียว กันนับซ้ำ)')}
      <div class="scroll"><table class="in"><thead><tr><th>ชั้น</th><th>มีคาน</th><th>b</th><th>h (ซม.)</th><th>D บนคาน (t/m)</th><th>L (t/m)</th><th>W ที่ระดับ (t)</th><th>E ที่ระดับ (t)</th></tr></thead><tbody>
      ${M.storeys.map((_, j) => `<tr><td>${j + 1}</td><td><input type="checkbox" data-p="${p}.beams.${j}.on" data-t="b" ${fr.beams[j].on ? 'checked' : ''}></td><td>${cell(`${p}.beams.${j}.b`)}</td><td>${cell(`${p}.beams.${j}.h`)}</td><td>${cell(`${p}.beams.${j}.wD`)}</td><td>${cell(`${p}.beams.${j}.wL`)}</td><td>${cell(`${p}.W.${j}`)}</td><td>${cell(`${p}.E.${j}`)}</td></tr>`).join('')}
      </tbody></table></div><p class="note">D = SDL + ผนัง (น้ำหนักคานเองคิดให้), W/E ที่ระดับกระทำที่แนวแรกของ frame</p>
      <h3>แรงด้านข้างแผ่บนแนวเสา (ทั้งความสูง)</h3><div class="grid3">${num(p + '.wcol.W', 'W (t/m)')}${num(p + '.wcol.E', 'E (t/m)')}${sl(p + '.wcol.line', 'แนวเสา', lines)}</div>
      <h3>แรงที่จุดต่อ (t)</h3><div class="scroll"><table class="in"><thead><tr><th>แนว</th><th>ชั้น</th><th>Case</th><th>Fx →</th><th>Fy ↓</th><th></th></tr></thead><tbody>
      ${fr.nodal.map((q, i) => `<tr><td>${cell(`${p}.nodal.${i}.line`)}</td><td>${cell(`${p}.nodal.${i}.level`)}</td><td><select data-p="${p}.nodal.${i}.case" data-t="s">${['D', 'L', 'W', 'E'].map(c => `<option ${q.case === c ? 'selected' : ''}>${c}</option>`).join('')}</select></td><td>${cell(`${p}.nodal.${i}.Fx`)}</td><td>${cell(`${p}.nodal.${i}.Fy`)}</td><td><button data-del="${i}" aria-label="ลบ">×</button></td></tr>`).join('')}
      </tbody></table></div><div class="bar" style="margin-top:6px"><button id="addN">+ แรงที่จุดต่อ</button><button id="cpyF">สร้างสำเนา frame นี้ไปแนวอื่น</button></div>`;
    }
    B.innerHTML = h;
  }
  if (tab === 'col') {
    const c = M.columns[selCol], p = `columns.${selCol}`;
    let h = `<div class="chips">${M.columns.map((c, k) => { const r = RUN && RUN.cols[k]; const st = r && !r.error ? (r.ok ? 'ok' : 'ng') : ''; return `<button data-colsel="${k}" aria-pressed="${k === selCol}" class="${st}">${esc(c.name)}</button>`; }).join('')}<button id="addCol">+ เสา</button></div>`;
    if (c) {
      const rb = c.rebar;
      h += `<div class="grid3"><label>ชื่อ<input type="text" data-p="${p}.name" data-t="str" value="${esc(c.name)}"></label>${sl(p + '.i', 'แนว x', gl('X'))}${sl(p + '.j', 'แนว y', gl('Y'))}</div>
      <div class="grid2">${num(p + '.cx', 'cx — ด้านขนาน X (ซม.)')}${num(p + '.cy', 'cy — ด้านขนาน Y (ซม.)')}</div>
      <h3>การจัดเหล็ก</h3>${sl(p + '.rebar.type', 'รูปแบบ', [['perim', 'รอบรูป (มุม / ด้าน X / ด้าน Y คนละขนาดได้)'], ['custom', 'กำหนดพิกัดเอง']])}`;
      if (rb.type === 'custom') h += `<label>u, v (ซม. จากศูนย์กลาง), DB (มม.) — บรรทัดละเส้น<textarea data-p="${p}.rebar.list" data-t="str" rows="7" style="width:100%">${esc(rb.list || '')}</textarea></label><button id="toCustom">สร้างจากแบบรอบรูปปัจจุบัน</button>`;
      else h += `<div class="grid2">${num(p + '.rebar.nX', 'จำนวนเส้น/ด้านขนาน X (รวมมุม)', 1, 1)}${num(p + '.rebar.nY', 'จำนวนเส้น/ด้านขนาน Y (รวมมุม)', 1, 1)}</div>
        <div class="grid3">${sl(p + '.rebar.dbc', 'เหล็กมุม', DB)}${sl(p + '.rebar.dbx', 'กลางด้าน X', DB)}${sl(p + '.rebar.dby', 'กลางด้าน Y', DB)}</div>`;
      h += `<div class="grid2">${sl(p + '.dt', 'เหล็กปลอก', [[0.6, 'RB6'], [0.9, 'RB9'], [1.0, 'DB10'], [1.2, 'DB12']])}${num(p + '.cover', 'covering ถึงผิวปลอก (ซม.)')}</div>
      <div class="bar" style="margin-top:8px"><button id="dupCol">ทำสำเนาเสานี้</button><button id="delCol">ลบเสานี้</button><button data-tab="auto" class="pri">Autodesign เสานี้ →</button></div>`;
    }
    B.innerHTML = h;
  }
  if (tab === 'auto') {
    const a = M.auto, c = M.columns[selCol];
    B.innerHTML = `<p>เสา <b>${esc(c ? c.name : '-')}</b> — กดค้นหาครั้งเดียว ระบบรันทั้ง 3 รูปแบบ (หาเหล็ก / หาขนาดเสา / หาทั้งคู่) แล้วแสดงเป็นรายการทางขวา เลือกรูปแบบเพื่อกรอง, ดับเบิลคลิกรายการเพื่อดู/แก้หน้าตัดและนำไปใช้</p>
    <h3>เหล็กที่ใช้ได้</h3><div class="chips">${DB.map(([v, t]) => `<label class="ck"><input type="checkbox" data-sz="${v}" ${a.sizes.includes(v) ? 'checked' : ''}> ${t}</label>`).join('')}</div>
    ${ck('auto.mixed', 'ให้มีเหล็กหลายขนาดในหน้าตัดได้ (มุมใหญ่สุด)')}${ck('auto.lockDb', 'ล็อกขนาดเหล็ก (ใช้ขนาดปัจจุบัน)')}${ck('auto.lockN', 'ล็อกจำนวนเหล็ก (ใช้จำนวนปัจจุบัน)')}
    <div class="grid3">${num('auto.nmin', 'เส้น/ด้าน ต่ำสุด', 1, 1)}${num('auto.nmax', 'เส้น/ด้าน สูงสุด', 1, 1)}${num('auto.nOpt', 'จำนวนทางเลือก', 1, 1)}</div>
    <h3>ช่วงขนาดเสา (รูปแบบหาขนาดเสา / หาทั้งคู่)</h3><div class="grid3">${num('auto.cxMin', 'cx ต่ำสุด')}${num('auto.cxMax', 'cx สูงสุด')}${num('auto.step', 'step (ซม.)')}${num('auto.cyMin', 'cy ต่ำสุด')}${num('auto.cyMax', 'cy สูงสุด')}</div>
    <p class="note">ล็อก cx หรือ cy ให้ใส่ต่ำสุด = สูงสุด. เงื่อนไข: ผ่านทุก combo, Mc/M1st ≤ 1.4, ρ 1–8%, ช่องว่างเหล็ก ≥ max(4 ซม., 1.5db), ระยะเรียง ≤ ${M.opt.smax} ซม.</p>
    <div class="bar"><button class="pri" id="autoOne">Autodesign เสานี้ (3 รูปแบบ)</button><button id="autoAll">Auto ทุกต้น (ใช้ทางเลือกถูกสุด)</button></div><p class="note" id="autoMsg">${esc(autoTxt)}</p>`;
  }
  if (tab === 'cmb') {
    if (!M.combos) M.combos = JSON.parse(JSON.stringify(RCC.CODES[M.code].combos));
    const C = RCC.CODES[M.code];
    B.innerHTML = `<p class="note">${esc(C.name)} — ${esc(C.windNote)}. combo ที่มี W/E จะถูกแตกเป็น X+, X−, Y+, Y− อัตโนมัติ</p>
    <div class="scroll"><table class="in"><thead><tr><th>ID</th><th>D</th><th>L</th><th>W</th><th>E</th><th></th></tr></thead><tbody>
    ${M.combos.map((c, i) => `<tr><td>${esc(c.id)}<br><span class="note">${esc(c.txt)}</span></td>${['D', 'L', 'W', 'E'].map(k => `<td><input type="number" step="any" data-cf="${i}.${k}" value="${c.f[k] || 0}"></td>`).join('')}<td><button data-cdel="${i}" aria-label="ลบ">×</button></td></tr>`).join('')}
    </tbody></table></div><div class="bar" style="margin-top:6px"><button id="addC">+ เพิ่ม combo</button><button id="rstC">รีเซ็ตตามมาตรฐาน</button></div>`;
  }
  if (tab === 'opt') B.innerHTML = `<div class="grid2">${num('opt.psiBase', 'ψ ที่ฐาน (fixed ≈ 1.0, pin = 10)')}${num('opt.alpha', 'α load contour (PCA)')}
    ${num('opt.modCol', 'Stiffness modifier เสา')}${num('opt.modBeam', 'Stiffness modifier คาน')}${num('opt.smax', 'ระยะเรียงเหล็กสูงสุด (ซม.)')}</div>
    ${sl('opt.kns', 'k nonsway (δns)', [['1', 'k = 1.0 (conservative)'], ['chart', 'k จาก alignment chart']])}
    ${sl('opt.dsMethod', 'วิธีหา δs', [['b', '(b) ΣPc — ตามหนังสือ'], ['a', '(a) Q: 1/(1−Q)'], ['auto', 'auto: (a) ถ้า ≤ 1.5 ไม่งั้น (b)']])}
    ${sl('opt.EI', 'EI ของเสา (δns)', [['a', '0.4EcIg/(1+βdns)'], ['b', '(0.2EcIg+EsIse)/(1+βdns)']])}
    ${sl('opt.biax', 'วิธีตรวจ biaxial (ตัดสินผล)', [['contour', 'PCA load contour (Bresler)'], ['bresler', 'Bresler reciprocal load'], ['exact', 'Exact strain compatibility (ช้ากว่า)']])}`;
}

/* ---------------- events ---------------- */
let tmr;
const schedule = () => { clearTimeout(tmr); tmr = setTimeout(compute, 350); };
document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.p) {
    const t = el.dataset.t;
    const v = t === 'b' ? el.checked : t === 'str' ? el.value : t === 's' ? (isNaN(+el.value) ? el.value : +el.value) : (+el.value) / (+el.dataset.sc || 1);
    setP(el.dataset.p, v);
    if (/\.(i|j|line|type)$|wcol\.line|auto\.mode/.test(el.dataset.p)) renderTabs();
    if (!el.dataset.p.startsWith('auto.')) schedule();
  } else if (el.dataset.cf) {
    const [i, k] = el.dataset.cf.split('.'); M.combos[+i].f[k] = +el.value; schedule();
  } else if (el.dataset.sz) {
    const v = +el.dataset.sz; M.auto.sizes = el.checked ? [...new Set([...M.auto.sizes, v])] : M.auto.sizes.filter(x => x !== v);
  } else if (el.classList.contains('lst')) {
    const arr = el.value.split(/[,\s]+/).filter(Boolean).map(Number).filter(x => x > 0);
    const k = el.dataset.l;
    if (k === 'storeys') { if (arr.length) M.storeys = arr; } else M.grid[k.split('.')[1]] = arr;
    sync(); schedule();
  }
});
document.addEventListener('change', e => { if (e.target.classList.contains('lst') || /\.name$/.test(e.target.dataset.p || '')) renderTabs(); });
document.addEventListener('click', e => {
  const b = e.target.closest('button, [data-colsel]'); if (!b) return;
  const curFr = () => (selFr.d === 'X' ? M.framesX : M.framesY)[selFr.k];
  if (b.dataset.tab) { tab = b.dataset.tab; renderTabs(); }
  if (b.dataset.colsel != null) { selCol = +b.dataset.colsel; AUTO = null; renderTabs(); showCol(); }
  if (b.dataset.frsel) { const [d, k] = b.dataset.frsel.split('.'); selFr = { d, k: +k }; renderTabs(); }
  if (b.dataset.del != null && curFr()) { curFr().nodal.splice(+b.dataset.del, 1); renderTabs(); schedule(); }
  if (b.id === 'addN') { curFr().nodal.push({ line: 0, level: M.storeys.length, case: 'D', Fx: 0, Fy: 0 }); renderTabs(); }
  if (b.id === 'addFX' || b.id === 'addFY') {
    const d = b.id === 'addFX' ? 'X' : 'Y', g = +$(d === 'X' ? 'nfX' : 'nfY').value, L = d === 'X' ? M.framesX : M.framesY;
    if (L.some(fr => +fr.grid === g)) { selFr = { d, k: L.findIndex(fr => +fr.grid === g) }; } else { L.push(newFrame(d, g)); selFr = { d, k: L.length - 1 }; }
    renderTabs(); schedule();
  }
  if (b.id === 'delF') { (selFr.d === 'X' ? M.framesX : M.framesY).splice(selFr.k, 1); sync(); renderTabs(); schedule(); }
  if (b.id === 'cpyF') {
    const d = selFr.d, L = d === 'X' ? M.framesX : M.framesY, n = (d === 'X' ? M.grid.y : M.grid.x).length;
    let g = 0; while (g <= n && L.some(fr => +fr.grid === g)) g++;
    if (g > n) { alertMsg('ทุกแนวมี frame ครบแล้ว'); return; }
    const cp = JSON.parse(JSON.stringify(curFr())); cp.grid = g; L.push(cp); selFr = { d, k: L.length - 1 }; renderTabs(); schedule();
  }
  if (b.id === 'addCol') { const c = JSON.parse(JSON.stringify(M.columns[selCol] || BOOK().columns[0])); c.name = 'C' + (M.columns.length + 1); M.columns.push(c); selCol = M.columns.length - 1; renderTabs(); schedule(); }
  if (b.id === 'dupCol') { const c = JSON.parse(JSON.stringify(M.columns[selCol])); c.name += "'"; M.columns.push(c); selCol = M.columns.length - 1; renderTabs(); schedule(); }
  if (b.id === 'delCol' && M.columns.length > 1) { M.columns.splice(selCol, 1); sync(); renderTabs(); schedule(); }
  if (b.id === 'toCustom') { const s = RCC.makeSection(Object.assign({}, M.columns[selCol], { rebar: Object.assign({}, M.columns[selCol].rebar, { type: 'perim' }) }), M.mat); M.columns[selCol].rebar.list = s.bars.map(q => `${q.u.toFixed(1)}, ${q.v.toFixed(1)}, ${Math.round(q.db * 10)}`).join('\n'); renderTabs(); schedule(); }
  if (b.dataset.cdel) { M.combos.splice(+b.dataset.cdel, 1); renderTabs(); schedule(); }
  if (b.id === 'addC') { M.combos.push({ id: 'U' + (M.combos.length + 1), txt: 'ผู้ใช้กำหนด', ref: 'user', f: { D: 1, L: 0, W: 0, E: 0 } }); renderTabs(); }
  if (b.id === 'rstC') { M.combos = null; renderTabs(); schedule(); }
  if (b.id === 'autoOne') autoOne();
  if (b.id === 'autoAll') autoAll();
});
const alertMsg = t => { $('err').textContent = t; };
$('code').innerHTML = Object.entries(RCC.CODES).map(([k, c]) => `<option value="${k}">${esc(c.name)}</option>`).join('');
$('code').addEventListener('change', e => { M.code = e.target.value; M.combos = null; renderTabs(); compute(); });
$('svcW').addEventListener('change', e => { M.windService = e.target.checked; compute(); });
$('runBtn').addEventListener('click', compute);
$('selC').addEventListener('change', () => { sel.ci = +$('selC').value; drawSel(); });
$('selS').addEventListener('change', () => { sel.si = +$('selS').value; drawSel(); });
$('govBtn').addEventListener('click', () => { if (R && R.gov) { sel = { ci: R.gov.ci, si: R.gov.si }; drawSel(); } });
$('cpBtn').addEventListener('click', async () => { $('json').value = JSON.stringify(M); try { await navigator.clipboard.writeText($('json').value); $('cpMsg').textContent = 'คัดลอกแล้ว'; } catch (e) { $('cpMsg').textContent = 'คัดลอกจากช่องด้านล่างได้เลย'; } });
$('ldBtn').addEventListener('click', () => { try { M = migrate(JSON.parse($('json').value)); sync(); renderTabs(); compute(); $('cpMsg').textContent = 'โหลดแล้ว'; } catch (e) { $('cpMsg').textContent = 'JSON ไม่ถูกต้อง'; } });
$('exBtn').addEventListener('click', () => { M = BOOK(); selCol = 0; AUTO = null; renderTabs(); compute(); });

/* ---------------- run ---------------- */
function compute() {
  $('code').value = M.code; $('svcW').checked = !!M.windService;
  $('svcWrap').style.display = RCC.CODES[M.code].serviceWind ? '' : 'none';
  try { localStorage.setItem('rcc-model-v2', JSON.stringify(M)); } catch (e) { }
  try {
    const t0 = performance.now();
    RUN = RCC.run(M); RUN.ms = performance.now() - t0; $('err').textContent = '';
  } catch (e) { $('err').textContent = 'คำนวณไม่ได้: ' + e.message; return; }
  drawPlan(); showCol();
  if (tab === 'col') { const ch = document.querySelectorAll('[data-colsel]'); ch.forEach(b => { const r = RUN.cols[+b.dataset.colsel]; b.classList.toggle('ok', !!(r && r.ok)); b.classList.toggle('ng', !!(r && !r.error && !r.ok)); }); }
}
function showCol() {
  if (!RUN) return;
  R = RUN.cols[selCol];
  if (!R || R.error) { $('verdict').innerHTML = `<div class="warn">${esc(R ? R.error : 'ไม่มีเสา')}</div>`; ['figX', 'figY', 'figSec', 'figTake', 'pmX', 'pmY', 'cont', 'contNote', 'sumTbl', 'report'].forEach(id => { $(id).innerHTML = ''; }); return; }
  sel = R.gov ? { ci: R.gov.ci, si: R.gov.si } : { ci: 0, si: 0 };
  drawVerdict(); drawAuto(); drawFrames(); drawSection(); drawTake(); drawSummary(); drawSel();
  document.querySelectorAll('#planTbl tr[data-colsel]').forEach(tr => tr.classList.toggle('gov', +tr.dataset.colsel === selCol));
}

/* ---------------- verdict ---------------- */
function drawVerdict() {
  const g = R.gov, C = R.combos[g.ci], row = C.rows[g.si], ok = R.ok;
  const s = R.sec;
  $('verdict').innerHTML = `<div class="verdict"><div class="big ${ok ? 'pass' : 'fail'}">${ok ? 'ผ่าน' : 'ไม่ผ่าน'}</div>
  <div><b>${esc(R.col.name)}</b> (x${R.col.i}, y${R.col.j}) ${s.cx}×${s.cy} ซม. ${esc(s.label)} (ρg = ${f(R.rho * 100)}%) — <b>D/C = ${f(g.ratio, 3)}</b> ที่ ${esc(C.cb.id)} ชั้น ${row.st} · Mc/M1st สูงสุด ${f(R.amp, 2)}<br>
  <span class="note">Pu = ${f(T(row.Pu))} t, Mc,X = ${f(TM(row.dir.X.Mc))} t-m, Mc,Y = ${f(TM(row.dir.Y.Mc))} t-m · ปลอกห่างไม่เกิน ${f(R.tieMax, 0)} ซม. (ACI ${R.cl.tie}) · ราคา ≈ ${f(R.cost.total, 0)} ฿/ม. (เหล็ก ${f(R.cost.steelKg, 1)} กก./ม.) · ${esc(R.code.name)} · ${f(RUN.ms, 0)} ms</span>
  ${R.warnings.map(w => `<div class="warn">⚠ ${esc(w)}</div>`).join('')}</div></div>`;
}

/* ---------------- plan view + all-column table ---------------- */
function drawPlan() {
  const gx = [0]; M.grid.x.forEach(s => gx.push(gx[gx.length - 1] + s));
  const gy = [0]; M.grid.y.forEach(s => gy.push(gy[gy.length - 1] + s));
  const W = 760, pad = 56, wx = Math.max(gx[gx.length - 1], 1), wy = gy[gy.length - 1];
  const sc = Math.min((W - 2 * pad) / wx, wy ? 360 / wy : 99, 70), H = Math.max(150, wy * sc + 2 * pad);
  const ox = (W - gx[gx.length - 1] * sc) / 2, oy = (H + gy[gy.length - 1] * sc) / 2;
  const X = x => ox + x * sc, Y = y => oy - y * sc;
  let s = '';
  gx.forEach((x, i) => { s += `<line x1="${X(x)}" x2="${X(x)}" y1="${Y(gy[gy.length - 1]) - 22}" y2="${Y(0) + 22}" stroke="var(--line)" stroke-dasharray="4 4"/><text x="${X(x)}" y="${Y(0) + 38}" text-anchor="middle" font-size="12">x${i}</text>`; });
  gy.forEach((y, j) => { s += `<line y1="${Y(y)}" y2="${Y(y)}" x1="${X(0) - 22}" x2="${X(gx[gx.length - 1]) + 22}" stroke="var(--line)" stroke-dasharray="4 4"/><text x="${X(0) - 30}" y="${Y(y) + 4}" text-anchor="end" font-size="12">y${j}</text>`; });
  M.framesX.forEach(fr => { const y = gy[fr.grid]; if (y != null) s += `<line x1="${X(0)}" x2="${X(gx[gx.length - 1])}" y1="${Y(y)}" y2="${Y(y)}" stroke="var(--brown)" stroke-width="4" opacity=".75"/>`; });
  M.framesY.forEach(fr => { const x = gx[fr.grid]; if (x != null) s += `<line y1="${Y(0)}" y2="${Y(gy[gy.length - 1])}" x1="${X(x)}" x2="${X(x)}" stroke="var(--brown)" stroke-width="4" opacity=".75"/>${gy.length === 1 ? `<path d="M${X(x)} ${Y(0)}v-26" stroke="var(--brown)" stroke-width="4" opacity=".75"/>` : ''}`; });
  const k = 0.5;
  gx.forEach((x, i) => gy.forEach((y, j) => {
    const ci = M.columns.findIndex(c => +c.i === i && +c.j === j);
    if (ci < 0) { s += `<rect x="${X(x) - 5}" y="${Y(y) - 5}" width="10" height="10" fill="var(--mute)"/>`; return; }
    const c = M.columns[ci], r = RUN && RUN.cols[ci], w = c.cx * k, h = c.cy * k;
    const col = !r || r.error ? 'var(--mute)' : r.ok ? 'var(--ok)' : 'var(--bad)';
    s += `<g data-colsel="${ci}" style="cursor:pointer"><rect x="${X(x) - w / 2}" y="${Y(y) - h / 2}" width="${w}" height="${h}" fill="${col}" stroke="${ci === selCol ? 'var(--mag)' : 'var(--ink)'}" stroke-width="${ci === selCol ? 4 : 1.5}"/>
      <text x="${X(x) + w / 2 + 4}" y="${Y(y) - h / 2 - 2}" font-size="12" font-weight="700">${esc(c.name)}</text>
      <text x="${X(x) + w / 2 + 4}" y="${Y(y) - h / 2 + 12}" font-size="11">${r && !r.error ? f(r.gov.ratio, 2) : ''}</text></g>`;
  }));
  $('plan').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="แปลนเสา">${s}</svg><p class="note">เส้นน้ำตาล = frame ที่ป้อน · สี่เหลี่ยมเขียว/แดง = เสาที่ออกแบบ (ผ่าน/ไม่ผ่าน) กดเพื่อดูรายละเอียด · จุดเทา = เสาอื่น</p>`;
  $('planTbl').innerHTML = `<table class="stack"><thead><tr><th>เสา</th><th>แนว</th><th>ขนาด</th><th>เหล็ก</th><th>ρg</th><th>D/C</th><th>วิกฤต</th><th>฿/ม.</th><th>ผล</th></tr></thead><tbody>
  ${RUN.cols.map((r, k) => r.error ? `<tr data-colsel="${k}"><td>${esc(r.col.name)}</td><td colspan="8" class="warn">${esc(r.error)}</td></tr>` : `<tr data-colsel="${k}" style="cursor:pointer"><td><b>${esc(r.col.name)}</b></td><td>x${r.col.i} y${r.col.j}</td><td>${r.sec.cx}×${r.sec.cy}</td><td>${esc(r.sec.label)}</td><td>${f(r.rho * 100)}%</td><td>${f(r.gov.ratio, 3)}</td><td>${esc(r.combos[r.gov.ci].cb.id)} ชั้น ${r.combos[r.gov.ci].rows[r.gov.si].st}</td><td>${f(r.cost.total, 0)}</td><td class="${r.ok ? 'ok' : 'ng'}">${r.ok ? 'ผ่าน' : 'ไม่ผ่าน'}</td></tr>`).join('')}</tbody></table>`;
}

/* ---------------- frame elevation (frames through the selected column) ---------------- */
function drawFrames() {
  ['X', 'Y'].forEach(d => {
    const FR = R.FRS[d];
    if (!FR) { $('fig' + d).innerHTML = `<b>Frame ${d}</b><p class="note">ไม่มี Frame ${d} ผ่านเสานี้ → ทิศ ${d} ตรวจแบบเสายึดรั้ง (k = 1, M = M2,min). เพิ่ม frame ได้ในแท็บ Frames</p>`; return; }
    const F = FR.F, fr = F.fr, W = 520, Hh = 400, pad = 56, dl = R.DL[d];
    const Xs = F.X, Hs = F.H, xmax = Math.max(Xs[Xs.length - 1], 300), ymax = Hs[Hs.length - 1];
    const sc = Math.min((W - 2 * pad) / xmax, (Hh - 2 * pad) / ymax);
    const ox = (W - Xs[Xs.length - 1] * sc) / 2, X = x => ox + x * sc, Y = y => Hh - pad + 10 - y * sc;
    let s = '';
    for (let j = 1; j < Hs.length; j++) if (fr.beams[j - 1].on && Xs.length > 1) {
      s += `<line x1="${X(0)}" y1="${Y(Hs[j])}" x2="${X(Xs[Xs.length - 1])}" y2="${Y(Hs[j])}" stroke="var(--brown)" stroke-width="5"/>`;
      s += `<text x="${X(Xs[Xs.length - 1]) + 6}" y="${Y(Hs[j]) + 4}" font-size="11" style="fill:var(--mute)">${fr.beams[j - 1].b}×${fr.beams[j - 1].h}</text>`;
    }
    Xs.forEach((x, i) => {
      const des = i === dl, gi = d === 'X' ? [i, fr.grid] : [fr.grid, i], other = M.columns.find(c => +c.i === gi[0] && +c.j === gi[1]);
      s += `<line x1="${X(x)}" y1="${Y(0)}" x2="${X(x)}" y2="${Y(ymax)}" stroke="${des ? 'var(--mag)' : 'var(--ink)'}" stroke-width="${des ? 7 : other ? 5 : 3}"/>`;
      s += `<path d="M${X(x) - 14} ${Y(0)}h28" stroke="var(--ink)" stroke-width="2"/>` + [0, 1, 2, 3].map(k => `<path d="M${X(x) - 12 + k * 8} ${Y(0)}l-6 8" stroke="var(--ink)"/>`).join('');
      s += `<text x="${X(x)}" y="${Y(0) + 26}" text-anchor="middle" font-size="12">${d === 'X' ? 'x' : 'y'}${i}${other ? ' ' + esc(other.name) : ''}</text>`;
    });
    const sp = d === 'X' ? M.grid.x : M.grid.y;
    for (let i = 1; i < Xs.length; i++) s += `<text x="${(X(Xs[i - 1]) + X(Xs[i])) / 2}" y="${Y(ymax) - 10}" text-anchor="middle" font-size="12" style="fill:var(--mute)">${f(sp[i - 1], 2)} ม.</text>`;
    for (let j = 1; j < Hs.length; j++) s += `<text x="${X(0) - 10}" y="${(Y(Hs[j - 1]) + Y(Hs[j])) / 2}" text-anchor="end" font-size="12" style="fill:var(--mute)">${f(M.storeys[j - 1], 2)}</text>`;
    const arrow = (x, y, len, col) => `<path d="M${x - len} ${y}H${x}m-7 -5l7 5l-7 5" stroke="${col}" stroke-width="2" fill="none"/>`;
    fr.W.forEach((P, j) => { if (P) s += arrow(X(0), Y(Hs[j + 1]), 34, 'var(--mag)') + `<text x="${X(0) - 36}" y="${Y(Hs[j + 1]) - 6}" font-size="11">W ${P}t</text>`; });
    fr.E.forEach((P, j) => { if (P) s += arrow(X(0), Y(Hs[j + 1]) + 12, 34, 'var(--brown)') + `<text x="${X(0) - 36}" y="${Y(Hs[j + 1]) + 26}" font-size="11">E ${P}t</text>`; });
    if (fr.wcol.W || fr.wcol.E) {
      const xl = X(Xs[fr.wcol.line]);
      for (let k = 0; k <= 8; k++) s += arrow(xl - 2, Y(ymax * k / 8), 22, 'var(--mag)');
      s += `<text x="${xl - 28}" y="${Y(ymax * 0.06)}" text-anchor="end" font-size="11" style="fill:var(--mag)">w = ${fr.wcol.W || fr.wcol.E} t/m</text>`;
    }
    const seen = {}; fr.nodal.forEach(q => { if (q.Fy) { const key = q.line + '_' + q.level, n = seen[key] = (seen[key] || 0) + 1, x = X(Xs[q.line] ?? 0), y = Y(Hs[q.level] ?? 0); s += `<path d="M${x} ${y - 34}V${y - 4}m-5 -7l5 7l5 -7" stroke="var(--brown)" stroke-width="2" fill="none"/><text x="${x + 6}" y="${y - 40 + n * 12}" font-size="11">${q.case} ${q.Fy}t</text>`; } });
    const cant = FR.segs.some(sg => sg.cant);
    $('fig' + d).innerHTML = `<b>${frName(d, fr)}</b> <span class="note">${Xs.length - 1} ช่วง · ${esc(R.col.name)} = สีชมพู${cant ? ' · มีช่วง cantilever (ไม่มีคานยึดปลาย)' : ''}</span>
      <svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Frame ${d} elevation">${s}</svg>`;
  });
}

/* ---------------- section sketch ---------------- */
function drawSection() {
  const s = R.sec, W = 300, H = 300, sc = Math.min(220 / s.cx, 220 / s.cy), cx = W / 2, cy = H / 2;
  let g = `<rect x="${cx - s.cx * sc / 2}" y="${cy - s.cy * sc / 2}" width="${s.cx * sc}" height="${s.cy * sc}" fill="var(--sea)" stroke="var(--ink)" stroke-width="2"/>`;
  const ti = s.cover + s.dt / 2;
  g += `<rect x="${cx - (s.cx / 2 - ti) * sc}" y="${cy - (s.cy / 2 - ti) * sc}" width="${(s.cx - 2 * ti) * sc}" height="${(s.cy - 2 * ti) * sc}" fill="none" stroke="var(--brown)" stroke-width="${Math.max(1.5, s.dt * sc)}" rx="4"/>`;
  const sizes = [...new Set(s.bars.map(b => b.db))].sort((a, b) => b - a), shade = ['var(--ink)', 'var(--mag)', 'var(--brown)', 'var(--mute)'];
  s.bars.forEach(b => { g += `<circle cx="${cx + b.u * sc}" cy="${cy - b.v * sc}" r="${Math.max(3, b.db / 2 * sc)}" fill="${shade[sizes.indexOf(b.db) % 4]}"/>`; });
  g += `<text x="${cx}" y="${cy + s.cy * sc / 2 + 22}" text-anchor="middle" font-size="13">cx = ${s.cx} ซม. (แกน X →)</text><text x="${cx + s.cx * sc / 2 + 10}" y="${cy}" font-size="13" transform="rotate(-90 ${cx + s.cx * sc / 2 + 16} ${cy})" text-anchor="middle">cy = ${s.cy}</text>`;
  const leg = sizes.map((d, i) => `<span style="color:${shade[i % 4]}">● DB${Math.round(d * 10)}</span>`).join(' ');
  $('figSec').innerHTML = `<b>หน้าตัด ${esc(R.col.name)}</b> <span class="note">${esc(s.label)}, Ast = ${f(s.Ast)} ซม.² ${leg}</span><svg viewBox="0 0 ${W} ${H}">${g}</svg>`;
}

/* ---------------- load takedown table ---------------- */
function drawTake() {
  $('figTake').innerHTML = `<b>Load takedown ${esc(R.col.name)} (service, ที่โคนแต่ละชั้น)</b><table class="stack"><thead><tr><th>ชั้น</th><th>PD,X</th><th>PD,Y</th><th>ΣPD (t)</th><th>ΣPL (t)</th></tr></thead><tbody>
  ${R.takedown.slice().reverse().map(r => `<tr><td>${r.st}</td><td>${f(T(r.DX))}</td><td>${f(T(r.DY))}</td><td>${f(T(r.D))}</td><td>${f(T(r.L))}</td></tr>`).join('')}</tbody></table>
  <p class="note">P จาก Frame X + Frame Y ที่ผ่านเสาต้นนี้รวมกัน (น้ำหนักเสาเองนับใน frame ที่ติ๊กไว้)</p>`;
}

/* ---------------- autodesign ---------------- */
const MODES = [['rebar', 'ล็อกหน้าตัด → หาเหล็ก'], ['size', 'ล็อกเหล็ก → หาขนาดเสา'], ['both', 'หาทั้งขนาดเสาและเหล็ก']];
function runAuto(k) {                      // run all 3 modes for column k
  const res = {}, base = JSON.parse(JSON.stringify(M.auto));
  MODES.forEach(([m]) => { res[m] = RCC.autoDesign(M, k, Object.assign({}, base, { mode: m })); res[m].options.forEach(o => { o.mode = m; }); });
  return res;
}
function autoOne() {
  if (!M.auto.sizes.length) { $('autoMsg').textContent = autoTxt = 'เลือกขนาดเหล็กอย่างน้อย 1 ขนาด'; return; }
  $('autoMsg').textContent = autoTxt = 'กำลังค้นหาทั้ง 3 รูปแบบ…';
  setTimeout(() => {
    try { AUTO = { col: selCol, res: runAuto(selCol), filter: AUTO && AUTO.filter || 'rebar', pick: null }; }
    catch (e) { $('autoMsg').textContent = autoTxt = 'ค้นหาไม่ได้: ' + e.message; return; }
    const r = AUTO.res, ms = MODES.reduce((s, [m]) => s + r[m].ms, 0), tr = MODES.reduce((s, [m]) => s + r[m].tried, 0);
    $('autoMsg').textContent = autoTxt = `ลอง ${tr} แบบ ใน ${f(ms / 1000, 1)} วินาที → ` + MODES.map(([m, t]) => `${t}: ${r[m].options.length}`).join(' · ');
    drawAuto(); $('autoCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 30);
}
function autoAll() {
  $('autoMsg').textContent = autoTxt = 'กำลังค้นหาทุกต้น (3 รูปแบบ)…';
  setTimeout(() => {
    const msg = [];
    M.columns.forEach((c, k) => {
      const r = runAuto(k), all = MODES.flatMap(([m]) => r[m].options).filter(o => o.ok).sort((a, b) => a.cost - b.cost);
      const op = all[0];
      if (op) { c.cx = op.cx; c.cy = op.cy; c.rebar = Object.assign({}, op.rebar, { list: c.rebar.list || '' }); msg.push(`${c.name}: ${op.cx}×${op.cy} ${op.R.sec.label}`); }
      else msg.push(`${c.name}: ไม่พบแบบที่ผ่าน`);
    });
    AUTO = null; $('autoMsg').textContent = autoTxt = 'ใช้แบบถูกสุดของทุกรูปแบบ → ' + msg.join(' · '); renderTabs(); compute();
  }, 30);
}
function applyCol(cx, cy, rebar, dt, cover) {
  const c = M.columns[AUTO ? AUTO.col : selCol];
  Object.assign(c, { cx, cy, rebar: Object.assign({}, rebar, { list: c.rebar.list || '' }) });
  if (dt) c.dt = dt; if (cover) c.cover = cover;
  tab = 'col'; renderTabs(); compute();
}
function mini(s, size = 64) {               // small section sketch
  const sc = (size - 8) / Math.max(s.cx, s.cy), w = s.cx * sc, h = s.cy * sc, sizes = [...new Set(s.bars.map(b => b.db))].sort((a, b) => b - a), hs = size / 2;
  return `<svg width="${size}" height="${size}" viewBox="${-hs} ${-hs} ${size} ${size}" style="width:${size}px"><rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" fill="var(--sea)" stroke="var(--ink)"/>${s.bars.map(b => `<circle cx="${b.u * sc}" cy="${-b.v * sc}" r="${Math.max(1.6, b.db / 2 * sc)}" fill="${['var(--ink)', 'var(--mag)', 'var(--brown)'][sizes.indexOf(b.db) % 3]}"/>`).join('')}</svg>`;
}
const rbTxt = rb => rb.type === 'custom' ? 'กำหนดเอง' : `มุม DB${Math.round(rb.dbc * 10)} · ด้าน X ${rb.nX} เส้น${rb.nX > 2 ? ` (กลาง DB${Math.round(rb.dbx * 10)})` : ''} · ด้าน Y ${rb.nY} เส้น${rb.nY > 2 ? ` (กลาง DB${Math.round(rb.dby * 10)})` : ''}`;
function drawAuto() {
  const el = $('autoCard');
  if (!AUTO || AUTO.col !== selCol) { el.hidden = true; return; }
  el.hidden = false;
  const r = AUTO.res, fl = AUTO.filter, list = r[fl].options;
  const head = `<div class="chips" role="tablist">${MODES.map(([m, t]) => `<button data-afil="${m}" aria-pressed="${m === fl}">${t} (${r[m].options.length})</button>`).join('')}</div>`;
  const body = list.length ? `<div class="scroll"><table class="alist"><thead><tr><th></th><th>หน้าตัด</th><th>เหล็กเสริม</th><th>ρg</th><th>D/C</th><th>วิกฤต</th><th>฿/ม.</th><th></th></tr></thead><tbody>
    ${list.map((op, k) => { const g = op.R.gov, cb = op.R.combos[g.ci].cb, st = op.R.combos[g.ci].rows[g.si].st;
      return `<tr data-aopt="${k}" class="${AUTO.pick === k ? 'gov' : ''}" tabindex="0"><td>${mini(op.R.sec, 44)}</td><td><b>${op.cx}×${op.cy}</b></td>
      <td><b>${esc(op.R.sec.label)}</b><br><span class="note">${esc(rbTxt(op.rebar))}</span>${op.tags.length ? '<br>' + op.tags.map(t => `<span class="tag">${esc(t)}</span>`).join(' ') : ''}</td>
      <td>${f(op.R.rho * 100)}%</td><td class="${op.ok ? 'ok' : 'ng'}">${f(op.ratio, 3)}</td><td>${esc(cb.id)} ชั้น ${st}</td><td><b>${f(op.cost, 0)}</b><br><span class="note">${f(op.R.cost.steelKg, 1)} กก.</span></td>
      <td><button data-aview="${k}">ดู/แก้</button></td></tr>`; }).join('')}</tbody></table></div>
    <p class="note">ดับเบิลคลิกแถว (หรือกด ดู/แก้) เพื่อเปิดหน้าตัด แก้ขนาดและเหล็กแล้วตรวจใหม่อัตโนมัติ ก่อนกด "นำไปใช้"</p>`
    : `<p class="warn">${esc(r[fl].note || 'ไม่พบแบบที่ผ่านในรูปแบบนี้')}</p>`;
  $('autoBody').innerHTML = head + body;
}

/* ---------------- popup: view / edit / re-check one option ---------------- */
let POP = null;
function openPop(op) {
  POP = { cx: op.cx, cy: op.cy, rebar: Object.assign({}, op.rebar), dt: M.columns[AUTO ? AUTO.col : selCol].dt, cover: M.columns[AUTO ? AUTO.col : selCol].cover, mode: op.mode };
  $('pop').hidden = false; drawPop(true);
}
function popCheck() {
  const idx = AUTO ? AUTO.col : selCol, c = M.columns[idx];
  const col = Object.assign({}, c, { cx: POP.cx, cy: POP.cy, rebar: Object.assign({}, POP.rebar, { type: 'perim' }), dt: POP.dt, cover: POP.cover });
  try { return RCC.checkColumn(M, idx, col); } catch (e) { return { error: e.message }; }
}
function drawPop(full) {
  const p = POP, R2 = popCheck();
  if (full) {
    const nI = (k, lab, step = 1) => `<label>${lab}<input type="number" step="${step}" data-pop="${k}" value="${k.startsWith('rebar.') ? p.rebar[k.slice(6)] : p[k]}"></label>`;
    const sI = (k, lab) => `<label>${lab}<select data-pop="${k}">${DB.map(([v, t]) => `<option value="${v}" ${p.rebar[k.slice(6)] === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
    $('popForm').innerHTML = `<div class="grid2">${nI('cx', 'cx (ซม.)', 5)}${nI('cy', 'cy (ซม.)', 5)}${nI('rebar.nX', 'เส้น/ด้านขนาน X')}${nI('rebar.nY', 'เส้น/ด้านขนาน Y')}</div>
      <div class="grid3">${sI('rebar.dbc', 'เหล็กมุม')}${sI('rebar.dbx', 'กลางด้าน X')}${sI('rebar.dby', 'กลางด้าน Y')}</div>
      <div class="grid2"><label>เหล็กปลอก<select data-pop="dt">${[[0.6, 'RB6'], [0.9, 'RB9'], [1.0, 'DB10'], [1.2, 'DB12']].map(([v, t]) => `<option value="${v}" ${p.dt === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>${nI('cover', 'covering (ซม.)', 0.5)}</div>`;
  }
  if (R2.error) { $('popRes').innerHTML = `<p class="warn">${esc(R2.error)}</p>`; return; }
  const g = R2.gov, row = R2.combos[g.ci].rows[g.si], s = R2.sec;
  const top = R2.combos.flatMap(C => C.rows.map(rw => ({ C, rw }))).sort((a, b) => b.rw.ratio - a.rw.ratio).slice(0, 5);
  $('popTitle').textContent = `${M.columns[AUTO ? AUTO.col : selCol].name} — ${s.cx}×${s.cy} ${s.label}`;
  $('popRes').innerHTML = `<div class="popg"><div>${bigSec(s)}</div><div>
    <div class="big ${R2.ok ? 'pass' : 'fail'}" style="font-size:36px">${R2.ok ? 'ผ่าน' : 'ไม่ผ่าน'}</div>
    <p><b>D/C = ${f(g.ratio, 3)}</b> ที่ ${esc(R2.combos[g.ci].cb.id)} ชั้น ${row.st}<br>
    Pu = ${f(T(row.Pu))} t · Mc,X = ${f(TM(row.dir.X.Mc))} / φMn,X = ${row.capX ? f(TM(row.capX.phiM)) : '–'} t-m<br>
    Mc,Y = ${f(TM(row.dir.Y.Mc))} / φMn,Y = ${row.capY ? f(TM(row.capY.phiM)) : '–'} t-m<br>
    Ast = ${f(s.Ast)} ซม.² · ρg = ${f(R2.rho * 100)}% · Mc/M1st สูงสุด ${f(R2.amp, 2)}<br>
    ราคา ${f(R2.cost.total, 0)} ฿/ม. (เหล็ก ${f(R2.cost.steelKg, 1)} กก./ม.) · ปลอกห่าง ≤ ${f(R2.tieMax, 0)} ซม.</p>
    ${R2.warnings.filter(w => !/ไม่มี Frame/.test(w)).map(w => `<div class="warn">⚠ ${esc(w)}</div>`).join('')}
    </div></div>
    <table><thead><tr><th>5 กรณีวิกฤต</th><th>ชั้น</th><th>Pu (t)</th><th>Mc,X</th><th>Mc,Y</th><th>D/C</th></tr></thead><tbody>
    ${top.map(({ C, rw }) => `<tr><td>${esc(C.cb.id)}</td><td>${rw.st}</td><td>${f(T(rw.Pu))}</td><td>${f(TM(rw.dir.X.Mc))}</td><td>${f(TM(rw.dir.Y.Mc))}</td><td>${f(rw.ratio, 3)}</td></tr>`).join('')}</tbody></table>`;
  $('popApply').disabled = false;
}
function bigSec(s) {
  const W = 240, sc = 200 / Math.max(s.cx, s.cy), sizes = [...new Set(s.bars.map(b => b.db))].sort((a, b) => b - a), shade = ['var(--ink)', 'var(--mag)', 'var(--brown)', 'var(--mute)'];
  let g = `<rect x="${-s.cx * sc / 2}" y="${-s.cy * sc / 2}" width="${s.cx * sc}" height="${s.cy * sc}" fill="var(--sea)" stroke="var(--ink)" stroke-width="2"/>`;
  const ti = s.cover + s.dt / 2;
  g += `<rect x="${-(s.cx / 2 - ti) * sc}" y="${-(s.cy / 2 - ti) * sc}" width="${(s.cx - 2 * ti) * sc}" height="${(s.cy - 2 * ti) * sc}" fill="none" stroke="var(--brown)" stroke-width="${Math.max(1.5, s.dt * sc)}" rx="3"/>`;
  s.bars.forEach(b => { g += `<circle cx="${b.u * sc}" cy="${-b.v * sc}" r="${Math.max(2.5, b.db / 2 * sc)}" fill="${shade[sizes.indexOf(b.db) % 4]}"/>`; });
  return `<svg viewBox="${-W / 2} ${-W / 2} ${W} ${W + 20}" style="max-width:260px">${g}<text x="0" y="${W / 2 + 12}" text-anchor="middle" font-size="12">${s.cx}×${s.cy} · ${sizes.map((d, i) => `<tspan style="fill:${shade[i % 4]}">● DB${Math.round(d * 10)}</tspan>`).join(' ')}</text></svg>`;
}
document.addEventListener('dblclick', e => { const tr = e.target.closest('tr[data-aopt]'); if (tr && AUTO) { AUTO.pick = +tr.dataset.aopt; openPop(AUTO.res[AUTO.filter].options[AUTO.pick]); } });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('pop').hidden) $('pop').hidden = true;
  const tr = e.target.closest && e.target.closest('tr[data-aopt]'); if (tr && e.key === 'Enter' && AUTO) openPop(AUTO.res[AUTO.filter].options[+tr.dataset.aopt]);
});
document.addEventListener('click', e => {
  const t = e.target;
  if (t.dataset.afil) { AUTO.filter = t.dataset.afil; AUTO.pick = null; drawAuto(); }
  if (t.dataset.aview != null) { AUTO.pick = +t.dataset.aview; drawAuto(); openPop(AUTO.res[AUTO.filter].options[AUTO.pick]); }
  const tr = t.closest('tr[data-aopt]'); if (tr && !t.dataset.aview) { AUTO.pick = +tr.dataset.aopt; document.querySelectorAll('tr[data-aopt]').forEach(x => x.classList.toggle('gov', x === tr)); }
  if (t.id === 'popClose' || t.id === 'pop') $('pop').hidden = true;
  if (t.id === 'popApply' && POP) { $('pop').hidden = true; applyCol(POP.cx, POP.cy, Object.assign({}, POP.rebar, { type: 'perim' }), POP.dt, POP.cover); }
});
let popT;
document.addEventListener('input', e => {
  const k = e.target.dataset && e.target.dataset.pop; if (!k || !POP) return;
  const v = +e.target.value; if (!(v > 0)) return;
  if (k.startsWith('rebar.')) POP.rebar[k.slice(6)] = v; else POP[k] = v;
  $('popApply').disabled = true; clearTimeout(popT); popT = setTimeout(() => drawPop(false), 250);
});

/* ---------------- generic xy plot ---------------- */
function plot({ series, points, xlab, ylab, W = 520, H = 400, xmin = null, ymin = null }) {
  const fin = p => isFinite(p[0]) && isFinite(p[1]);
  series = series.map(s => Object.assign({}, s, { pts: s.pts.filter(fin) })).filter(s => s.pts.length);
  points = points.filter(p => isFinite(p.x) && isFinite(p.y));
  const all = series.flatMap(s => s.pts).concat(points.map(p => [p.x, p.y]), [[1, 1]]);
  let x0 = xmin ?? Math.min(0, ...all.map(p => p[0])), x1 = Math.max(...all.map(p => p[0])) * 1.08;
  let y0 = ymin ?? Math.min(0, ...all.map(p => p[1])), y1 = Math.max(...all.map(p => p[1])) * 1.06;
  const L = 58, Rr = 14, Tt = 14, B = 44, X = x => L + (x - x0) / (x1 - x0) * (W - L - Rr), Y = y => H - B - (y - y0) / (y1 - y0) * (H - Tt - B);
  const tick = (a, b) => { const r = (b - a) / 5, p = 10 ** Math.floor(Math.log10(r)), m = [1, 2, 5, 10].find(m => m * p >= r) * p; const o = []; for (let v = Math.ceil(a / m) * m; v <= b; v += m) o.push(+v.toFixed(6)); return o; };
  let s = '';
  tick(x0, x1).forEach(v => { s += `<line x1="${X(v)}" x2="${X(v)}" y1="${Tt}" y2="${H - B}" stroke="var(--line)"/><text x="${X(v)}" y="${H - B + 16}" text-anchor="middle" font-size="11">${v}</text>`; });
  tick(y0, y1).forEach(v => { s += `<line x1="${L}" x2="${W - Rr}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="11">${v}</text>`; });
  s += `<line x1="${X(0)}" x2="${X(0)}" y1="${Tt}" y2="${H - B}" stroke="var(--ink)"/><line x1="${L}" x2="${W - Rr}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--ink)"/>`;
  series.forEach(se => { s += `<polyline points="${se.pts.map(p => X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join(' ')}" fill="none" stroke="${se.color}" stroke-width="${se.w || 2.2}" ${se.dash ? 'stroke-dasharray="6 5"' : ''}/>`;
    if (se.label) { const p = se.pts[Math.floor(se.pts.length * (se.at || 0.5))]; s += `<text x="${X(p[0]) + 6}" y="${Y(p[1]) - 6}" font-size="12" fill="${se.color}" style="fill:${se.color}">${esc(se.label)}</text>`; } });
  points.forEach(p => { s += `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="${p.r || 3.5}" fill="${p.color}" ${p.ring ? 'stroke="var(--ink)" stroke-width="2"' : ''}><title>${esc(p.t || '')}</title></circle>`;
    if (p.label) s += `<text x="${X(p.x) + 8}" y="${Y(p.y) - 8}" font-size="12" font-weight="700">${esc(p.label)}</text>`; });
  s += `<text x="${(L + W - Rr) / 2}" y="${H - 8}" text-anchor="middle" font-size="12">${esc(xlab)}</text><text x="14" y="${(Tt + H - B) / 2}" font-size="12" transform="rotate(-90 14 ${(Tt + H - B) / 2})" text-anchor="middle">${esc(ylab)}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}">${s}</svg>`;
}

function drawPM() {
  const C = R.combos[sel.ci], row = C.rows[sel.si];
  ['X', 'Y'].forEach(d => {
    const cv = R.curves[d], key = d === 'X' ? 'MX' : 'MY';
    const nomi = cv.pts.map(p => [TM(Math.abs(p[key])), T(p.P)]);
    const des = cv.pts.map(p => [TM(Math.abs(p.phi * p[key])), T(Math.min(p.phi * p.P, cv.phiPmax))]);
    const pts = [];
    R.combos.forEach((c, ci) => c.rows.forEach((r, si) => { if (ci === sel.ci && si === sel.si) return; pts.push({ x: TM(r.dir[d].Mc), y: T(r.Pu), color: 'var(--mute)', r: 2.6, t: `${c.cb.id} ชั้น ${r.st}` }); }));
    pts.push({ x: TM(row.dir[d].Mc), y: T(row.Pu), color: 'var(--mag)', r: 6, ring: true, label: `${C.cb.id} ชั้น ${row.st}` });
    $('pm' + d).innerHTML = `<b>รอบแกน ${d === 'X' ? 'Frame X (ลึก cx)' : 'Frame Y (ลึก cy)'}</b> <span class="note">เส้นประ = Pn-Mn, เส้นทึบ = φPn-φMn, จุด = (Mc, Pu) ทุก combo/ชั้น</span>` +
      plot({ series: [{ pts: nomi, color: 'var(--mute)', dash: true, label: 'Pn–Mn', at: 0.35 }, { pts: des, color: 'var(--brown)', w: 3, label: 'φPn–φMn', at: 0.55 }], points: pts, xlab: 'M (t-m)', ylab: 'P (t)' });
  });
  // Mx-My contour at Pu
  const cont = row.cont || RCC.contourAt(R.code, R.sec, row.Pu, 31);
  const mx0 = row.capX ? row.capX.phiM : 0, my0 = row.capY ? row.capY.phiM : 0, a = M.opt.alpha;
  const pca = Array.from({ length: 41 }, (_, i) => { const t = i / 40, my = my0 * t; return [TM(mx0 * Math.max(0, 1 - t ** a) ** (1 / a)), TM(my)]; });
  $('cont').innerHTML = `<b>Mx–My ที่ Pu = ${f(T(row.Pu))} t</b>` + plot({
    series: [{ pts: cont.map(p => [TM(p.MX), TM(p.MY)]), color: 'var(--brown)', w: 3, label: 'exact', at: 0.5 }, { pts: pca, color: 'var(--mute)', dash: true, label: `load contour α=${a}`, at: 0.8 }],
    points: [{ x: TM(row.dir.X.Mc), y: TM(row.dir.Y.Mc), color: 'var(--mag)', r: 6, ring: true, label: 'Mu' }], xlab: 'φMn,X (t-m)', ylab: 'φMn,Y (t-m)', W: 420, H: 380 });
  $('contNote').innerHTML = `<p>เส้นทึบ = interaction surface จริงที่ Pu นี้ (หมุนแกนสะเทิน 0–90°, strain compatibility) · เส้นประ = PCA load contour (Mux/φMnx)<sup>α</sup> + (Muy/φMny)<sup>α</sup> = 1</p>
   <p>จุดชมพู = (Mc,X, Mc,Y) ของ ${esc(C.cb.id)} ชั้น ${row.st}: exact D/C = <b>${f(row.ex, 3)}</b>, load contour = <b>${f(row.lc, 3)}</b>, Bresler = <b>${f(row.bres.ratio, 3)}</b>${row.bres.valid ? '' : ' (Pu < 0.1f\'cAg — Bresler reciprocal ไม่เหมาะ)'}</p>`;
}

/* ---------------- summary table ---------------- */
function drawSummary() {
  let h = `<table class="stack"><thead><tr><th>Combo</th><th>ชั้น</th><th>Pu (t)</th><th>Mc,X (t-m)</th><th>δs,X / δns,X</th><th>Mc,Y (t-m)</th><th>δs,Y / δns,Y</th><th>D/C</th></tr></thead><tbody>`;
  R.combos.forEach((C, ci) => C.rows.slice().reverse().forEach(r => {
    const si = C.rows.indexOf(r), gov = ci === R.gov.ci && si === R.gov.si, w = Math.min(100, r.ratio * 60);
    h += `<tr class="${gov ? 'gov' : ''}"><td>${esc(C.cb.id)}</td><td>${r.st}</td><td>${f(T(r.Pu))}</td><td>${f(TM(r.dir.X.Mc))}</td><td>${f(r.dir.X.ds, 3)} / ${f(r.dir.X.dns, 3)}</td><td>${f(TM(r.dir.Y.Mc))}</td><td>${f(r.dir.Y.ds, 3)} / ${f(r.dir.Y.dns, 3)}</td><td>${f(r.ratio, 3)}<span class="rbar ${r.ratio > 1 ? 'f' : ''}" style="width:${isFinite(w) ? w : 60}px"></span></td></tr>`;
  }));
  $('sumTbl').innerHTML = h + '</tbody></table>';
  $('selC').innerHTML = R.combos.map((C, i) => `<option value="${i}">${esc(C.cb.id)} : ${esc(C.cb.txt)}</option>`).join('');
}

function drawSel() {
  $('selC').value = sel.ci;
  const C = R.combos[sel.ci];
  $('selS').innerHTML = C.rows.map((r, i) => `<option value="${i}">ชั้น ${r.st}</option>`).join('');
  $('selS').value = sel.si;
  drawPM(); drawReport();
}

/* ---------------- step-by-step report ---------------- */
function drawReport() {
  const C = R.combos[sel.ci], row = C.rows[sel.si], cb = C.cb, cl = R.cl, s = R.sec, mat = M.mat;
  const cn = { '99': 'ACI 318-99', '08': 'ACI 318-08', '19': M.code === 'TH2566' ? 'วสท. 011008 / ACI 318-19' : 'ACI 318-19', '25': 'ACI 318-25' }[R.ver];
  const ref = k => `<span class="cl">[${cn} §${cl[k]}]</span>`;
  const eq = t => `<div class="eq">${t}</div>`;
  const pf = (ok, t) => `<span class="${ok ? 'ok' : 'ng'}">${ok ? 'OK' : 'NG'}${t ? ' — ' + t : ''}</span>`;
  const ety = mat.fy / mat.Es, Pmax = R.curves.X.phiPmax;
  let h = '';
  // 0 combination
  const latTxt = cb.lat ? `, ${cb.lat}${cb.dir} = ${f(cb.latF, 3)} (เครื่องหมาย ${cb.latF > 0 ? '+' : '−'} ทิศ ${cb.dir})` : '';
  h += `<h3>0. Load combination ${esc(cb.id)}</h3>${eq(`U = ${esc(cb.txt)} &nbsp; → ตัวคูณ D = ${f(cb.f.D, 3)}, L = ${f(cb.f.L, 3)}${latTxt}`)}
    <span class="cl">[${esc(cb.ref || '')}${M.code === 'TH2566' ? '' : ' · ' + cn + ' §' + cl.combo}]</span> ${R.code.serviceWind && M.windService && cb.lat === 'W' ? `<span class="note">W ที่ป้อนเป็นระดับใช้งาน → คูณ 1.6 ${ref('svcW')}</span>` : ''}`;
  // 1 material
  h += `<h3>1. วัสดุ</h3>${eq(`E<sub>c</sub> = 15,100√f'c = 15,100√${mat.fc} = ${f(R.E, 0)} ksc`)} ${ref('Ec')}
    ${eq(`β<sub>1</sub> = ${f(R.b1, 3)} ; E<sub>s</sub> = ${f(mat.Es, 0)} ksc ; ε<sub>ty</sub> = f<sub>y</sub>/E<sub>s</sub> = ${mat.fy}/${f(mat.Es, 0)} = ${f(ety, 5)}`)} ${ref('b1')}`;
  // 2 section
  h += `<h3>2. หน้าตัดเสา ${esc(R.col.name)} ${s.cx}×${s.cy} ซม., ${esc(s.label)}</h3>
    ${eq(`A<sub>g</sub> = ${s.cx}×${s.cy} = ${f(s.Ag, 0)} ซม.² ; A<sub>st</sub> (${esc(s.label)}) = ${f(s.Ast)} ซม.² ; ρ<sub>g</sub> = ${f(R.rho * 100)}% ${R.rho >= 0.01 && R.rho <= 0.08 ? '(1%–8% OK)' : '(นอกช่วง 1%–8%)'}`)} ${ref('rho')}
    ${eq(`P<sub>o</sub> = 0.85f'c(A<sub>g</sub> − A<sub>st</sub>) + f<sub>y</sub>A<sub>st</sub> = 0.85(${mat.fc})(${f(s.Ag, 0)} − ${f(s.Ast)}) + ${mat.fy}(${f(s.Ast)}) = ${f(T(s.Po))} t`)} ${ref('Po')}
    ${eq(`φP<sub>n,max</sub> = φ(0.80)P<sub>o</sub> = ${R.code.phi.c}(0.80)(${f(T(s.Po))}) = ${f(T(Pmax))} t ; P<sub>u</sub> = ${f(T(row.Pu))} t → ${pf(row.Pu <= Pmax)}`)} ${ref('Pmax')}`;
  // 3 takedown
  const td = R.takedown[row.st - 1];
  h += `<h3>3. Load takedown (ที่โคนเสาชั้น ${row.st})</h3>
    ${eq(`P<sub>D</sub> = P<sub>D,X</sub> + P<sub>D,Y</sub> = ${f(T(td.DX))} + ${f(T(td.DY))} = ${f(T(td.D))} t ; P<sub>L</sub> = ${f(T(td.LX))} + ${f(T(td.LY))} = ${f(T(td.L))} t`)}
    ${eq(`P<sub>u</sub> = ${f(cb.f.D, 3)}(${f(T(td.D))}) + ${f(cb.f.L, 3)}(${f(T(td.L))}) = <b>${f(T(row.Pu))} t</b>`)}
    ${eq(`β<sub>dns</sub> = P<sub>u,sustained</sub>/P<sub>u</sub> = ${f(T(row.PuD))}/${f(T(row.Pu))} = ${f(row.bdns, 3)} &nbsp;(D = sustained, L ไม่ sustained)`)} ${ref('bdns')}`;
  // 4 analysis results
  h += `<h3>4. ผลวิเคราะห์ frame (1st-order, service, เสาออกแบบชั้น ${row.st})</h3>
    <p class="note">Stiffness: เสา ${M.opt.modCol}I<sub>g</sub>, คาน ${M.opt.modBeam}I<sub>g</sub> ${ref('mod')} · โมเมนต์ปลาย (+ ทวนเข็มบน member), bottom / top</p>
    <div class="scroll"><table><thead><tr><th>Case</th><th>M<sub>X,bot</sub></th><th>M<sub>X,top</sub></th><th>M<sub>Y,bot</sub></th><th>M<sub>Y,top</sub></th><th>N<sub>X</sub> (t)</th><th>N<sub>Y</sub> (t)</th></tr></thead><tbody>
    ${['D', 'L', 'W', 'E'].map(cs => { const g = d => R.FRS[d] ? R.FRS[d].A[cs].res[row.dir[d].k] : null, a = g('X'), b = g('Y'), v = (x, i, fn, dd) => x ? f(fn(x[i]), dd) : '–'; return `<tr><td>${cs}</td><td>${v(a, 2, TM, 3)}</td><td>${v(a, 5, TM, 3)}</td><td>${v(b, 2, TM, 3)}</td><td>${v(b, 5, TM, 3)}</td><td>${v(a, 0, T, 2)}</td><td>${v(b, 0, T, 2)}</td></tr>`; }).join('')}
    </tbody></table></div><p class="note">หน่วย t-m (W, E = ทิศ +)</p>`;
  // 5 per direction
  ['X', 'Y'].forEach((d, n) => {
    const D = row.dir[d];
    if (D.noFrame) {
      h += `<h3>5${'ab'[n]}. ทิศ ${d} — ไม่มี frame ผ่านเสานี้</h3>${eq(`ถือเป็นเสายึดรั้ง (nonsway) k = 1.0, l<sub>u</sub> = ความสูงชั้น = ${f(D.lu, 0)} ซม., โมเมนต์ = M<sub>2,min</sub> (เหมือนการตรวจนอกระนาบในหนังสือ v1)`)}
        ${eq(`M<sub>2,min</sub> = P<sub>u</sub>(1.5 + 0.03h) = ${f(T(row.Pu))}(1.5 + 0.03×${D.h})/100 = ${f(TM(D.M2min), 3)} t-m`)} ${ref('M2min')}
        ${eq(`EI = ${M.opt.EI === 'b' ? '(0.2E<sub>c</sub>I<sub>g</sub> + E<sub>s</sub>I<sub>se</sub>)' : '0.4E<sub>c</sub>I<sub>g</sub>'}/(1 + β<sub>dns</sub>) = ${f(D.EIns / 1e9, 4)}×10⁹ ; P<sub>c</sub> = π²EI/l<sub>u</sub>² = ${f(T(D.Pc))} t ; δ<sub>ns</sub> = 1/(1 − P<sub>u</sub>/0.75P<sub>c</sub>) = ${f(D.dns, 3)}`)} ${ref('dns')}
        ${eq(`M<sub>c</sub> = δ<sub>ns</sub>M<sub>2,min</sub> = <b>${f(TM(D.Mc), 3)} t-m</b> ; kl<sub>u</sub>/r = ${f(D.klrN, 1)}`)}`;
      return;
    }
    const st = C.dirs[d].find(z => z.sg.storeys.includes(row.st)), sg = st.sg;
    const ps = v => v.free ? '∞ (ปลายอิสระ)' : v.base ? `${f(v.psi, 2)} (ฐาน)` : `${f(v.num / R.E, 0)}/${f(v.den / R.E, 0)} = ${f(v.psi, 3)}`;
    h += `<h3>5${'ab'[n]}. ทิศ ${d} — ดัด รอบความลึก h = ${D.h} ซม.</h3>`;
    h += `<b>(1) ψ และ k</b> ${ref('k')}${eq(`ψ = Σ(EI/l<sub>c</sub>)<sub>col</sub> / Σ(EI/l)<sub>beam</sub> (ตัด E<sub>c</sub> ออก, ซม.³): ψ<sub>A</sub>(บน) = ${ps(D.psiA)} ; ψ<sub>B</sub>(ล่าง) = ${ps(D.psiB)}`)}
      ${eq(`k<sub>sway</sub> = ${f(D.ks, 3)} (alignment chart, sway) ; k<sub>nonsway</sub> ใช้ = ${f(D.kns, 3)}${M.opt.kns === '1' ? ' (ใช้ 1.0 conservative)' : ''}`)}
      ${eq(`ช่วงยึดรั้ง (segment) ชั้น ${sg.storeys.join(',')}: l<sub>c</sub> = ${f(sg.lc, 0)} ซม., l<sub>u</sub> = ${f(sg.lu, 0)} ซม.${sg.cant ? ' — <b>cantilever</b> (ไม่มีคานยึดด้านบน)' : ''} ; r = 0.30h = ${f(D.r, 2)} ซม.`)}`;
    h += `<b>(2) Stability index Q</b> ${ref('Q')}${eq(`ΣP<sub>u</sub> = ${f(T(st.sumPu))} t ; V<sub>us</sub> = ${f(T(st.Vus))} t ; Δ<sub>o</sub> = ${f(st.d0, 4)} ซม. ; l<sub>c</sub> = ${f(sg.lc, 0)} ซม.`)}
      ${eq(`Q = ΣP<sub>u</sub>Δ<sub>o</sub>/(V<sub>us</sub>l<sub>c</sub>) = ${st.Vus > 0 ? `(${f(st.sumPu, 0)})(${f(st.d0, 4)})/((${f(st.Vus, 0)})(${f(sg.lc, 0)}))` : 'ไม่มีแรงด้านข้างใน combo นี้'} = ${f(st.Q, 4)} → ${st.sway ? `<b>SWAY</b>${sg.cant ? ' (cantilever ถือเป็น sway เสมอ)' : ' (Q > 0.05)'}` : '<b>NONSWAY</b> (Q ≤ 0.05)'}`)}`;
    if (st.sway) {
      h += `<b>(3) δs</b> ${ref('ds')}<div class="scroll"><table><thead><tr><th>แนว</th><th>P<sub>u</sub> (t)</th><th>ψ<sub>A</sub></th><th>ψ<sub>B</sub></th><th>k</th><th>P<sub>c</sub> = π²(0.4E<sub>c</sub>I<sub>g</sub>)/(kl<sub>u</sub>)² (t)</th></tr></thead><tbody>
        ${st.parts.map(p => `<tr><td>${p.line}${p.line === R.DL[d] ? ' ★' : ''}</td><td>${f(T(p.P))}</td><td>${f(p.psiA, 3)}</td><td>${f(p.psiB, 3)}</td><td>${f(p.k, 3)}</td><td>${f(T(p.Pc))}</td></tr>`).join('')}</tbody></table></div>
        ${eq(`(a) δ<sub>s</sub> = 1/(1 − Q) = ${f(st.dsA, 3)} ; (b) δ<sub>s</sub> = 1/(1 − ΣP<sub>u</sub>/0.75ΣP<sub>c</sub>) = 1/(1 − ${f(T(st.sumPu))}/(0.75×${f(T(st.sumPc))})) = ${f(st.dsB, 3)} → ใช้ (${st.dsM}) <b>δ<sub>s</sub> = ${f(D.ds, 3)}</b> (β<sub>ds</sub> = 0)`)}`;
    } else h += `<b>(3) δs</b> — nonsway → δ<sub>s</sub> = 1.0 ${ref('ds')}`;
    h += `<b>(4) โมเมนต์ปลาย</b>${eq(`M = M<sub>ns</sub> + δ<sub>s</sub>M<sub>s</sub>: ล่าง = ${f(TM(D.Mns[0]), 3)} + ${f(D.ds, 3)}(${f(TM(D.Ms[0]), 3)}) = ${f(TM(D.Mends[0]), 3)} ; บน = ${f(TM(D.Mns[1]), 3)} + ${f(D.ds, 3)}(${f(TM(D.Ms[1]), 3)}) = ${f(TM(D.Mends[1]), 3)} t-m`)}
      ${eq(`M<sub>2</sub> = ${f(TM(D.M2), 3)} t-m ; M<sub>1</sub> = ${f(TM(D.M1), 3)} t-m ; M<sub>1</sub>/M<sub>2</sub> = ${f(R.code.cur === '08' ? -D.ratio : D.ratio, 3)} ${R.code.cur === '08' ? '(+ = single curvature, ACI 318-08/99)' : '(− = single curvature, ACI 318-19)'}`)}`;
    h += `<b>(5) Slenderness</b> ${ref('lim')}${eq(`nonsway: kl<sub>u</sub>/r = ${f(D.kns, 2)}(${f(D.lu, 0)})/${f(D.r, 2)} = ${f(D.klrN, 1)} vs 34 + 12(M<sub>1</sub>/M<sub>2</sub>) ≤ 40 → ${f(D.limN, 1)} ; sway: k<sub>s</sub>l<sub>u</sub>/r = ${f(D.ks, 3)}(${f(D.luS, 0)})/${f(D.r, 2)} = ${f(D.klrS, 1)} vs 22`)}
      ${(D.sway ? D.klrS <= 22 : D.klrN <= D.limN) ? '<span class="note">เป็นเสาสั้นได้ (ละผลชะลูดได้) แต่ app คิด magnification ให้เสมอ — conservative</span>' : '<span class="note">เสาชะลูด → ต้องขยายโมเมนต์</span>'}
      ${Math.max(D.klrS, D.klrN) > 100 ? `<div class="warn">kl<sub>u</sub>/r > 100 — ACI 318-08 §10.10.1 ให้ใช้ 2nd-order analysis; ตรวจด้วย P-Δ</div>` : ''}`;
    if (D.cant) {
      h += `<b>(6) โมเมนต์ออกแบบ (cantilever)</b> ${ref('dsLen')}${eq(`โมเมนต์สูงสุดอยู่ที่ฐาน (ปลายยึด) → δ<sub>ns</sub> ตามความยาวไม่ควบคุม<br>M<sub>2,min</sub> = P<sub>u</sub>(1.5 + 0.03h) = ${f(T(row.Pu))}(1.5 + 0.03×${D.h})/100 = ${f(TM(D.M2min), 3)} t-m ${ref('M2min')}<br>M<sub>c</sub> = max(M<sub>2</sub>, δ<sub>s</sub>M<sub>2,min</sub>) = max(${f(TM(D.M2), 3)}, ${f(D.ds, 3)}×${f(TM(D.M2min), 3)}) = <b>${f(TM(D.Mc), 3)} t-m</b>`)}`;
    } else {
      h += `<b>(6) δns ตามความยาวเสา</b> ${ref('dns')}${eq(`EI = ${M.opt.EI === 'b' ? `(0.2E<sub>c</sub>I<sub>g</sub> + E<sub>s</sub>I<sub>se</sub>)/(1 + β<sub>dns</sub>), I<sub>se</sub> = ${f(D.Ise, 0)}` : '0.4E<sub>c</sub>I<sub>g</sub>/(1 + β<sub>dns</sub>)'} ; I<sub>g</sub> = ${f(D.Ig, 0)} ซม.⁴ → EI = ${f(D.EIns / 1e9, 4)}×10⁹ kg-ซม.²`)} ${ref('EI')}
        ${eq(`P<sub>c</sub> = π²EI/(kl<sub>u</sub>)² = π²(${f(D.EIns / 1e9, 4)}×10⁹)/(${f(D.kns, 2)}×${f(D.lu, 0)})² = ${f(T(D.Pc))} t`)}
        ${eq(`C<sub>m</sub> = ${D.transverse ? '1.0 (มีแรงกระทำตามขวางบนเสา)' : D.M2min > D.M2 ? '1.0 (M<sub>2,min</sub> ควบคุม)' : `0.6 − 0.4(M<sub>1</sub>/M<sub>2</sub>) = 0.6 − 0.4(${f(D.ratio, 3)})`} = ${f(D.Cm, 3)}`)} ${ref('Cm')}
        ${eq(`δ<sub>ns</sub> = C<sub>m</sub>/(1 − P<sub>u</sub>/0.75P<sub>c</sub>) = ${f(D.Cm, 3)}/(1 − ${f(T(row.Pu))}/(0.75×${f(T(D.Pc))})) = ${f(D.dns, 3)} ≥ 1.0`)}
        ${eq(`M<sub>2,min</sub> = P<sub>u</sub>(1.5 + 0.03h) = ${f(T(row.Pu))}(1.5 + 0.03×${D.h})/100 = ${f(TM(D.M2min), 3)} t-m`)} ${ref('M2min')}
        ${eq(`M<sub>c</sub> = δ<sub>ns</sub>·max(M<sub>2</sub>, M<sub>2,min</sub>) = ${f(D.dns, 3)} × ${f(TM(Math.max(D.M2, D.M2min)), 3)} = <b>${f(TM(D.Mc), 3)} t-m</b>`)}`;
    }
    h += `<b>(7) จำกัดผลลำดับที่สอง</b> ${ref('amp')}${eq(`M<sub>c</sub>/M<sub>1st</sub> = ${f(TM(D.Mc), 3)}/${f(TM(Math.max(D.M2first, D.M2min)), 3)} = ${f(D.amp, 3)} ≤ 1.40 → ${pf(D.amp <= 1.4)}`)}`;
  });
  // 6 capacity
  const cX = row.capX, cY = row.capY;
  const capTxt = (c, d) => c ? `φM<sub>n,${d}</sub> = ${f(TM(c.phiM), 3)} t-m (c = ${f(c.c, 2)} ซม., ε<sub>t</sub> = ${f(c.et, 5)}, φ = ${f(c.phi, 3)})` : 'P<sub>u</sub> เกิน φP<sub>n,max</sub>';
  h += `<h3>6. กำลังหน้าตัดที่ P<sub>u</sub> = ${f(T(row.Pu))} t (strain compatibility)</h3> ${ref('phi')}
    ${eq(capTxt(cX, 'X') + `<br>uniaxial X: M<sub>c,X</sub>/φM<sub>n,X</sub> = ${f(TM(row.dir.X.Mc), 3)}/${cX ? f(TM(cX.phiM), 3) : '–'} = ${f(row.rX, 3)}`)}
    ${eq(capTxt(cY, 'Y') + `<br>uniaxial Y: M<sub>c,Y</sub>/φM<sub>n,Y</sub> = ${f(TM(row.dir.Y.Mc), 3)}/${cY ? f(TM(cY.phiM), 3) : '–'} = ${f(row.rY, 3)}`)}`;
  // 7 biaxial
  const b = row.bres, a = M.opt.alpha;
  h += `<h3>7. Biaxial — รวม 2 แกน</h3> ${ref('biax')}
    ${eq(`(ก) PCA load contour: (M<sub>ux</sub>/φM<sub>nx</sub>)<sup>α</sup> + (M<sub>uy</sub>/φM<sub>ny</sub>)<sup>α</sup> = (${f(row.rX, 3)})<sup>${a}</sup> + (${f(row.rY, 3)})<sup>${a}</sup> = <b>${f(row.lc, 3)}</b> ≤ 1.0 → ${pf(row.lc <= 1)}`)}
    ${eq(`(ข) Bresler reciprocal: 1/φP<sub>ni</sub> = 1/φP<sub>nx</sub> + 1/φP<sub>ny</sub> − 1/φP<sub>o</sub> = 1/${f(T(b.PnX))} + 1/${f(T(b.PnY))} − 1/${f(T(b.phiPo))} → φP<sub>ni</sub> = ${f(T(b.Pni))} t ; P<sub>u</sub>/φP<sub>ni</sub> = <b>${f(b.ratio, 3)}</b> ${b.valid ? '' : '(P<sub>u</sub> < 0.1f\'cA<sub>g</sub>: ใช้ (ก) แทน)'}`)}
    ${eq(`(ค) Exact (หมุนแกนสะเทิน): D/C = <b>${f(row.ex, 3)}</b>`)}`;
  const ok = row.ratio <= 1;
  h += `<h3>8. สรุป</h3>${eq(`วิธีตัดสินที่เลือก: ${{ contour: 'PCA load contour', bresler: 'Bresler reciprocal', exact: 'Exact' }[M.opt.biax]} → D/C = <b>${f(row.ratio, 3)}</b> → <span class="${ok ? 'ok' : 'ng'}">${ok ? 'PASS' : 'FAIL'}</span>`)}
    ${ok ? '' : `<p>แนะนำ: เพิ่มเหล็กเสริม (ปุ่ม "หาเหล็กเสริมน้อยสุดที่ผ่าน" ในแท็บ เสา/เหล็ก), ขยายด้านที่ D/C สูง (${row.rX > row.rY ? 'cx' : 'cy'}), หรือเพิ่มคาน/ผนังยึดรั้งเพื่อลด k และ δs</p>`}`;
  $('report').innerHTML = h;
}


sync(); renderTabs(); compute();
}

/* ---------- Self-test card (v1.3): runs tests.js against the engine, read-only ---------- */
{
  const $ = id => document.getElementById(id);
  const esc = x => String(x).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const fmt = x => typeof x === 'number' ? (Math.abs(x) < 1e-3 && x !== 0 ? x.toExponential(3) : +x.toFixed(4)) : typeof x === 'boolean' ? (x ? 'ใช่' : 'ไม่') : esc(x);
  $('stBtn').addEventListener('click', () => {
    if (typeof RCC_TESTS !== 'function') { $('stMsg').textContent = 'โหลด tests.js ไม่ได้'; return; }
    $('stMsg').textContent = 'กำลังทดสอบ…'; $('stBtn').disabled = true;
    setTimeout(() => {
      const t0 = performance.now(), res = RCC_TESTS(RCC), nf = res.filter(r => !r.pass).length;
      let g = '', h = '<table class="st"><tr><th>ผล</th><th>รายการ</th><th>ค่าอ้างอิง</th><th>engine</th><th>หน่วย</th><th>ที่มา</th></tr>';
      res.forEach(r => {
        if (r.grp !== g) { g = r.grp; h += `<tr><td colspan="6"><b>${esc(g)}</b></td></tr>`; }
        h += `<tr><td class="${r.pass ? 'ok' : 'ng'}">${r.pass ? 'PASS' : 'FAIL'}</td><td>${esc(r.name)}</td><td>${fmt(r.exp)}</td><td>${fmt(r.got)}</td><td>${esc(r.unit || '')}</td><td class="note">${esc(r.ref)}</td></tr>`;
      });
      $('stBody').innerHTML = h + '</table>';
      $('stMsg').innerHTML = `<span class="${nf ? 'ng' : 'ok'}">${res.length - nf}/${res.length} ผ่าน${nf ? ` · ไม่ผ่าน ${nf}` : ''}</span> · ${Math.round(performance.now() - t0)} ms · engine v${RCC.VERSION}`;
      $('stBtn').disabled = false;
    }, 30);
  });
}
