/* =====================================================================
 * tests.js — Self-test suite for engine.js (RC Slender Column)
 * ---------------------------------------------------------------------
 * Runs in Node:   node tests.js            (exit code 1 if any test fails)
 * Runs in browser: RCC_TESTS(window.RCC)   → array of results (Self-test card)
 * Each result = { grp, name, ref, exp, got, tol, pass, unit }
 * Reference values come from:
 *   [B1] book "Slender Column ACI 318-19" v1 (design.py)  — 2-bay 3-storey frame, C1 30×30 4-DB20
 *   [B2] book v2 (wind ⟂ frame → 9 m cantilever), C1 30×70 8-DB20
 *   [H]  independent hand calculation (closed form, shown in ref text)
 *   [AC] Jackson–Moreland alignment chart (ACI R6.2.5)
 * ===================================================================== */
(function (root) {
  'use strict';

  /* ---------- models ---------- */
  const OPT = { psiBase: 1, kns: '1', dsMethod: 'b', EI: 'a', alpha: 1.15, modCol: 0.7, modBeam: 0.35, biax: 'contour', smax: 30 };
  const MAT = { fc: 240, fy: 4000, Es: 2.04e6, gc: 2400 };
  const beams = (on, h1, h2, wd) => [0, 1, 2].map(i => ({ on, b: 20, h: i === 0 ? h1 : h2, wD: wd[i], wL: 0 }));
  const perim = (nX, nY, dbc, dbx = dbc, dby = dbc) => ({ type: 'perim', nX, nY, dbc, dbx, dby });
  function bookModel(c1, withY) {
    return {
      code: 'ACI318-19', windService: true, mat: Object.assign({}, MAT), storeys: [3.5, 3.5, 2.0], grid: { x: [6, 6], y: [] },
      framesX: [{ grid: 0, beams: beams(true, 60, 50, [0.36, 0.36, 0.12]), W: [0, 0, 0], E: [0, 0, 0], wcol: { W: 0.36, E: 0, line: 1 },
        nodal: [{ line: 1, level: 3, case: 'D', Fy: 2 }, { line: 1, level: 3, case: 'L', Fy: 5 }], colSelfWt: true }],
      framesY: withY ? [{ grid: 1, beams: beams(false, 50, 50, [0, 0, 0]), W: [0, 0, 0], E: [0, 0, 0], wcol: { W: 0.36, E: 0, line: 0 }, nodal: [], colSelfWt: false }] : [],
      col: { cx: 30, cy: 30 },
      columns: [c1, { name: 'CE', i: 0, j: 0, cx: 30, cy: 30, dt: 1, cover: 4, rebar: perim(2, 2, 2) }],
      price: { conc: 2800, steel: 28, form: 350 }, opt: Object.assign({}, OPT)
    };
  }
  const v1 = () => bookModel({ name: 'C1', i: 1, j: 0, cx: 30, cy: 30, dt: 1, cover: 4, rebar: perim(2, 2, 2) }, false);
  const v2 = () => bookModel({ name: 'C1', i: 1, j: 0, cx: 30, cy: 70, dt: 1, cover: 4, rebar: perim(3, 3, 2) }, true);
  function cantModel(code) {                                 // single 3 m cantilever, w = 1 t/m lateral (X)
    return {
      code: code || 'ACI318-19', windService: false, mat: Object.assign({}, MAT), storeys: [3.0], grid: { x: [], y: [] },
      framesX: [{ grid: 0, beams: [{ on: false, b: 20, h: 50, wD: 0, wL: 0 }], W: [0], E: [0], wcol: { W: 1.0, E: 0, line: 0 }, nodal: [], colSelfWt: false }],
      framesY: [], col: { cx: 30, cy: 40 },
      columns: [{ name: 'K', i: 0, j: 0, cx: 30, cy: 40, dt: 1, cover: 4, rebar: perim(2, 2, 2) }],
      price: {}, opt: Object.assign({}, OPT)
    };
  }

  function RCC_TESTS(R) {
    const out = [];
    let grp = '';
    const T = (name, ref, exp, got, tol, unit = '') => {     // tol: relative (if < 1) on |exp|, or absolute when exp = 0
      const ok = typeof exp === 'boolean' ? exp === got
        : isFinite(got) && Math.abs(got - exp) <= (exp === 0 ? tol : Math.abs(exp) * tol) + 1e-12;
      out.push({ grp, name, ref, exp, got, tol, pass: !!ok, unit });
    };
    const guard = (g, fn) => { grp = g; try { fn(); } catch (e) { out.push({ grp, name: 'ERROR: ' + e.message, ref: '', exp: '', got: '', tol: 0, pass: false }); } };
    const PI = Math.PI, t = x => x / 1000, tm = x => x / 1e5;

    /* 1 — Book v1: U4-WX+ (1.2D+1.0L+1.6W), C1 30×30 4-DB20 */
    guard('1. หนังสือ v1 (เฟรม 2 ช่วง 3 ชั้น)', () => {
      const r = R.run(v1()), c = r.cols[0], C = c.combos.find(k => k.cb.id === 'U4-WX+');
      const Pu = [21936, 15957, 10604], M2 = [357036, 230741, 50584], dns = [1.075, 1.055, 1.008], Mc = [383936, 243377, 50983];
      C.rows.forEach((w, q) => {
        T(`Pu ชั้น ${w.st}`, '[B1] load takedown', t(Pu[q]), t(w.Pu), 0.001, 't');
        T(`M2 ชั้น ${w.st}`, '[B1] frame analysis', tm(M2[q]), tm(w.dir.X.M2), 0.001, 't-m');
        T(`δns ชั้น ${w.st}`, '[B1] ACI 6.6.4.5.2', dns[q], w.dir.X.dns, 0.002);
        T(`Mc ชั้น ${w.st}`, '[B1] Mc = δns·M2', tm(Mc[q]), tm(w.dir.X.Mc), 0.001, 't-m');
      });
      T('φMn ชั้น 1 @Pu', '[B1] P-M strain compatibility', tm(702138), tm(C.rows[0].capX.phiM), 0.001, 't-m');
      const P = R.prep(v1()), ci = P.combos.findIndex(k => k.id === 'U4-WX+');
      const Q = [0.0152, 0.0159, 0.0099];
      P.STAB[ci].X[0].forEach((s, q) => T(`Q ชั้น ${q + 1}`, '[B1] ACI 6.6.4.3 (nonsway ≤ 0.05)', Q[q], s.Q, 0.03));
      const s1 = P.STAB[ci].X[0][0].parts[1];
      T('ψA เสากลางชั้น 1', '[B1] ΣEI/lc(col)/ΣEI/l(beam)', 0.643, s1.psiA, 0.002);
      T('k (sway) เสากลางชั้น 1', '[B1] alignment chart', 1.263, s1.k, 0.002);
    });

    /* 2 — Book v2: wind ⟂ frame → C1 is a 9 m cantilever in Y */
    guard('2. หนังสือ v2 (เสายื่น 9 ม.)', () => {
      const r = R.run(v2()), c = r.cols[0], w = c.combos[c.gov.ci].rows[c.gov.si], d = w.dir.Y;
      T('k (ψ=1 / ∞)', '[B2] kSway(∞,1)', 2.328, d.ks, 0.002);
      T('δs (ΣPc method)', '[B2]/[H] 1/(1−ΣPu/0.75ΣPc)', 1.229, d.ds, 0.003);
      T('Mc,Y', '[H] max(M2, δs·M2)', 28.666, tm(d.Mc), 0.002, 't-m');
      T('φMn,Y @Pu', '[H] c = 12.20, εt = 0.0127, φ = 0.90', 34.012, tm(w.capY.phiM), 0.002, 't-m');
      T('D/C governing', '[B2] load contour α = 1.15', 0.853, c.gov.ratio, 0.006);
      T('ผ่าน (OK)', '[B2] 30×70 8-DB20', true, c.ok);
    });

    /* 3 — closed-form section strength (hand) */
    guard('3. กำลังหน้าตัด (สูตรปิด)', () => {
      const code = R.CODES['ACI318-19'];
      const sec = R.makeSection({ cx: 30, cy: 70, dt: 1, cover: 4, rebar: perim(3, 3, 2) }, MAT);
      const As = 8 * PI * 2 * 2 / 4, Po = 0.85 * 240 * (2100 - As) + 4000 * As;
      T('Po = 0.85f\'c(Ag−Ast)+fyAst', '[H] ACI 22.4.2.2', t(Po), t(sec.Po), 1e-6, 't');
      T('Po (ค่าในหนังสือ)', '[B2]', 523.80, t(sec.Po), 0.0005, 't');
      const cv = R.curve(code, sec, PI / 2);
      T('φPn,max = 0.80·0.65·Po', '[H] ACI 22.4.2.1', 272.38, t(cv.phiPmax), 0.0005, 't');
      // singly reinforced: 30×50, 2-DB20 at d = 45 cm only (tension) → Mn = As·fy(d − a/2)
      const s1 = R.makeSection({ cx: 30, cy: 50, dt: 1, cover: 4, rebar: { type: 'custom', list: '-8,-20,20\n8,-20,20' } }, MAT);
      const As1 = 2 * PI, a = As1 * 4000 / (0.85 * 240 * 30), Mn = As1 * 4000 * (45 - a / 2);
      const cap = R.capAt(R.curve(code, s1, PI / 2, 600), 0);
      T('Mn (P = 0) = As·fy(d − a/2)', `[H] a = ${a.toFixed(3)} ซม. ACI 22.2`, tm(0.9 * Mn), tm(cap.phiM), 0.003, 't-m');
      T('φ = 0.90 (tension-controlled)', '[H] εt ≫ εty + 0.003', 0.9, cap.phi, 1e-6);
      // mixed sizes 4-DB25 corners + 2-DB16 (Y face)
      const sm = R.makeSection({ cx: 30, cy: 70, dt: 1, cover: 4, rebar: perim(2, 3, 2.5, 2.5, 1.6) }, MAT);
      T('φMn,Y หลายขนาด 4-DB25+2-DB16 @25.2 t', '[H] strain compatibility', 32.499, tm(R.capAt(R.curve(code, sm, PI / 2), 25197).phiM), 0.002, 't-m');
      T('Ec = 15100√f\'c', '[H] ACI 19.2.2.1', 15100 * Math.sqrt(240), R.Ec(240), 1e-9, 'ksc');
      T('β1 (f\'c 240)', '[H] ACI 22.2.2.4.3', 0.85, R.beta1(240), 1e-9);
      T('β1 (f\'c 350)', '[H] 0.85 − 0.05(350−280)/70', 0.80, R.beta1(350), 1e-9);
    });

    /* 4 — alignment chart */
    guard('4. Alignment chart (k)', () => {
      T('sway ψ 0/0', '[AC] fixed–fixed', 1.0, R.kSway(0, 0), 0.001);
      T('sway ψ 0/∞', '[AC] fixed–free', 2.0, R.kSway(0, Infinity), 0.001);
      T('sway ψ 1/1', '[AC]', 1.317, R.kSway(1, 1), 0.002);
      T('sway ψ 1/∞', '[AC] book v2', 2.328, R.kSway(1, Infinity), 0.002);
      T('nonsway ψ 0/0', '[AC]', 0.5, R.kNonsway(0, 0), 0.001);
      T('nonsway ψ 0/∞', '[AC]', 0.699, R.kNonsway(0, Infinity), 0.002);
      T('nonsway ψ 1/1', '[AC]', 0.774, R.kNonsway(1, 1), 0.002);
      T('nonsway ψ ∞/∞', '[AC] pinned–pinned', 1.0, R.kNonsway(Infinity, Infinity), 0.001);
    });

    /* 5 — frame analysis closed form */
    guard('5. วิเคราะห์โครงสร้าง (สูตรปิด)', () => {
      const M = cantModel(), P = R.prep(M), FR = P.AN.X[0], k = FR.colOf(0, 1), res = FR.A.W.res[k];
      const w = 10, H = 300, I = 0.7 * 40 * 30 ** 3 / 12, E = R.Ec(240);
      T('V ฐาน = wH', '[H] 1 t/m × 3 m', 3.0, t(res[1]), 1e-6, 't');
      T('M ฐาน = wH²/2', '[H]', 4.5, tm(res[2]), 1e-6, 't-m');
      T('Δ ยอด = wH⁴/(8E·0.7Ig)', '[H] ACI 6.6.3.1.1 (0.70Ig)', w * H ** 4 / (8 * E * I), FR.drift('W', 0)[1], 1e-6, 'ซม.');
      T('M ปลายบน = 0', '[H]', 0, tm(res[5]), 1e-6, 't-m');
      // M2,min = Pu(1.5 + 0.03h) cm
      const r = R.run(Object.assign(cantModel(), { framesX: [Object.assign(cantModel().framesX[0], { nodal: [{ line: 0, level: 1, case: 'D', Fy: 10 }] })] }));
      const row = r.cols[0].combos[0].rows[0];
      T('M2,min = Pu(1.5+0.03h)', '[H] 14 t × (1.5+0.03·30) ซม. ACI 6.6.4.5.4', 14 * 2.4 / 100, row.dir.X.M2min / 1e5, 1e-6, 't-m');
    });

    /* 6 — strength reduction factor φ */
    guard('6. ตัวคูณลดกำลัง φ', () => {
      const sec = R.makeSection({ cx: 30, cy: 50, dt: 1, cover: 4, rebar: perim(2, 2, 2) }, MAT), ety = 4000 / 2.04e6;
      T('318-19 εt = εty → 0.65', 'ACI 21.2.2', 0.65, phiAt(R, 'ACI318-19', sec, ety), 1e-6);
      T('318-19 εt = εty+0.003 → 0.90', 'ACI 21.2.2', 0.90, phiAt(R, 'ACI318-19', sec, ety + 0.003), 1e-6);
      T('318-19 กึ่งกลาง → 0.775', 'ACI 21.2.2 (linear)', 0.775, phiAt(R, 'ACI318-19', sec, ety + 0.0015), 1e-6);
      T('318-08 εt = 0.004 → 0.817', 'ACI 9.3.2 (εt 0.002–0.005)', 0.65 + 0.25 * (0.004 - ety) / (0.005 - ety), phiAt(R, 'ACI318-08', sec, 0.004), 1e-6);
      T('318-08 εt = 0.005 → 0.90', 'ACI 9.3.2', 0.90, phiAt(R, 'ACI318-08', sec, 0.005), 1e-6);
      T('TH2566 tied φc = 0.65', 'กฎกระทรวง 2566 ข้อ 8', 0.65, R.CODES.TH2566.phi.c, 1e-9);
      T('318-25 cap @ P = Pb → φ ≤ 0.65', 'ACI 318-25 21.2.2.3', true, (() => { const S = R.makeSection({ cx: 30, cy: 50, dt: 1, cover: 4, rebar: perim(2, 2, 2) }, MAT);
        const dt = R.nominal(S, 0, 10).dt, cb = 0.003 * dt / (0.003 + ety), pb = R.nominal(S, 0, cb); pb.et = ety + 0.004; return R.phiOf(R.CODES['ACI318-25'], S, pb, 0) <= 0.65 + 1e-9; })());
      T('EIT-OLD tied φc = 0.70', 'ACI 318-99 9.3.2.2', 0.70, R.CODES['EIT-OLD'].phi.c, 1e-9);
    });

    /* 7 — load combinations */
    guard('7. Load combination', () => {
      const ex = (code, svc) => { const m = v1(); m.code = code; m.windService = svc; return R.expandCombos(m); };
      const f = (L, id) => L.find(c => c.id === id);
      let L = ex('TH2566', true);
      T('TH2566 U1 = 1.4D', 'ข้อ 7(1)', 1.4, f(L, 'U1').f.D, 1e-9);
      T('TH2566 U1 = 1.7L', 'ข้อ 7(1)', 1.7, f(L, 'U1').f.L, 1e-9);
      T('TH2566 U2 D = 0.75×1.4', 'ข้อ 7(2)', 1.05, f(L, 'U2-WX+').f.D, 1e-9);
      T('TH2566 U2 W = 1.6 (ไม่คูณซ้ำ)', 'ข้อ 7(2)', 1.6, f(L, 'U2-WX+').latF, 1e-9);
      T('TH2566 U3 = 0.9D + 1.6W', 'ข้อ 7(2)', 0.9, f(L, 'U3-WX−').f.D, 1e-9);
      L = ex('ACI318-19', true);
      T('318-19 U4 W ระดับใช้งาน ×1.6', 'ACI 5.3.5', 1.6, f(L, 'U4-WX+').latF, 1e-9);
      T('318-19 U3 0.5W ×1.6 = 0.8', 'ACI 5.3.1c + 5.3.5', 0.8, f(L, 'U3-WX+').latF, 1e-9);
      T('±W สมมาตร (WX− = −WX+)', 'expand ±', -f(L, 'U6-WX+').latF, f(L, 'U6-WX−').latF, 1e-9);
      L = ex('ACI318-19', false);
      T('318-19 W strength level = 1.0', 'ACI 5.3.1d', 1.0, f(L, 'U4-WX+').latF, 1e-9);
      L = ex('EIT-OLD', true);
      T('318-99 U2 W = 0.75×1.7', 'ACI 318-99 9.2.2', 1.275, f(L, 'U2-WX+').latF, 1e-9);
      T('318-08 จำนวน combo (U1,U2 + U3,U4,U6 × WX±)', 'Eq. 9-1…9-7', 8, ex('ACI318-08', true).length, 0);
      T('ไม่มี W แกน Y → ไม่สร้าง WY', 'expand', 0, ex('ACI318-19', true).filter(c => c.dir === 'Y').length, 0);
    });

    /* 8 — Autodesign invariants */
    guard('8. Autodesign', () => {
      const base = { sizes: [1.6, 2.0, 2.5, 2.8], mixed: true, nmin: 2, nmax: 6, cxMin: 25, cxMax: 60, cyMin: 25, cyMax: 90, step: 5, nOpt: 6 };
      ['rebar', 'size', 'both'].forEach(mode => {
        const a = R.autoDesign(v2(), 0, Object.assign({}, base, { mode }));
        T(`${mode}: มีตัวเลือก`, 'autoDesign', true, a.options.length > 0);
        T(`${mode}: ทุกตัวเลือก ผ่าน (D/C ≤ 1, detailing)`, 'designColumn full check', true, a.options.every(o => o.ok && o.ratio <= 1 && !o.R.detail.length));
        T(`${mode}: เรียงตามราคา`, 'cost/m ascending', true, a.options.every((o, q) => !q || o.cost >= a.options[q - 1].cost - 1e-9));
        if (mode === 'rebar') T('rebar: ล็อกหน้าตัด 30×70', 'mode rebar', true, a.options.every(o => o.cx === 30 && o.cy === 70));
        if (mode === 'size') T('size: ล็อกเหล็ก 8-DB20', 'mode size', true, a.options.every(o => o.R.sec.label === '8-DB20'));
      });
      const m = v2(), lk = R.autoDesign(m, 0, Object.assign({}, base, { mode: 'rebar', lockDb: true }));
      T('ล็อกขนาดเหล็ก → DB20 เท่านั้น', 'lockDb', true, lk.options.every(o => o.R.sec.dbMax === 2 && o.R.sec.dbMin === 2));
      const ck = R.checkColumn(m, 0, Object.assign({}, m.columns[0], { cx: 30, cy: 30, rebar: perim(2, 2, 2) }));
      T('checkColumn 30×30 (หนังสือ v2: ไม่ผ่าน)', '[B2] 30×30 unstable', false, !!ck.ok);
    });

    /* 9 — all code presets run without NaN */
    guard('9. ทุก code รันได้', () => {
      Object.keys(R.CODES).forEach(k => {
        const m = v2(); m.code = k; const r = R.run(m);
        T(`${k}: D/C เป็นตัวเลข`, 'run', true, r.cols.every(c => isFinite(c.gov.ratio) || c.gov.ratio === Infinity) && isFinite(r.cols[0].gov.ratio));
      });
    });
    return out;
  }
  // φ at a given εt straight from the engine's phiOf (tension side, P > 0 small → no 318-25 cap)
  function phiAt(R, code, sec, et) { return R.phiOf(R.CODES[code], sec, { et, P: 1, dt: 45 }, 0); }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = RCC_TESTS;
    if (require.main === module) {
      const R = require('./engine.js'), t0 = Date.now(), res = RCC_TESTS(R);
      let g = '';
      res.forEach(r => {
        if (r.grp !== g) { g = r.grp; console.log('\n' + g); }
        const v = x => typeof x === 'number' ? (Math.abs(x) < 1e-3 && x !== 0 ? x.toExponential(4) : +x.toFixed(4)) : x;
        console.log(`  ${r.pass ? 'PASS' : 'FAIL'}  ${r.name}  exp ${v(r.exp)}  got ${v(r.got)} ${r.unit || ''}  (${r.ref})`);
      });
      const nf = res.filter(r => !r.pass).length;
      console.log(`\n${res.length - nf}/${res.length} passed, ${nf} failed — ${Date.now() - t0} ms (engine v${R.VERSION})`);
      process.exit(nf ? 1 : 0);
    }
  } else root.RCC_TESTS = RCC_TESTS;
})(typeof window !== 'undefined' ? window : this);
