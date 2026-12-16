/* =====================================================================
 * engine.js — RC Slender Column Design Engine (calculation only, NO UI)
 * ---------------------------------------------------------------------
 * Same procedure as the book "Slender Column ACI 318-19" (v2):
 *   1) Load takedown + 2D frame analysis (direct stiffness, 1st order)
 *      stiffness modifiers 0.70Ig (column) / 0.35Ig (beam)
 *   2) psi -> k (Jackson-Moreland alignment chart, solved numerically)
 *   3) Story stability index Q -> sway / nonsway
 *   4) Sway magnifier delta_s (Q method or SumPc method)
 *   5) Nonsway magnifier delta_ns along length, Cm, M2,min
 *   6) P-M interaction (strain compatibility, any neutral-axis angle)
 *   7) Biaxial: PCA load contour, Bresler reciprocal, exact contour
 * Units inside engine: kg, cm (moments kg-cm). Inputs from UI are
 * converted by the UI layer (t, t/m, m).
 * Works in browser (window.RCC) and Node (module.exports).
 * ===================================================================== */
(function (root) {
  'use strict';
  const PI = Math.PI;

  /* ------------------------------------------------------------------
   * 1. CODE PRESETS — load combinations, phi, clause references
   *    f = factors on generic cases D, L, W, E.  W/E expanded later to
   *    WX+/WX-/WY+/WY- (and EX/EY).
   * ------------------------------------------------------------------ */
  const CODES = {
    'TH2566': {
      name: 'กฎกระทรวง พ.ศ. 2566 + วสท. 011008 (ACI 318-19 basis)',
      combos: [
        { id: 'U1', txt: '1.4D + 1.7L', ref: 'กฎกระทรวง 2566 ข้อ 7(1)', f: { D: 1.4, L: 1.7 } },
        { id: 'U2', txt: '0.75(1.4D + 1.7L) + 1.6W', ref: 'ข้อ 7(2)', f: { D: 1.05, L: 1.275, W: 1.6 } },
        { id: 'U3', txt: '0.9D + 1.6W', ref: 'ข้อ 7(2)', f: { D: 0.9, W: 1.6 } },
        { id: 'U4', txt: '0.75(1.4D + 1.7L) + 1.0E', ref: 'ข้อ 7(3)', f: { D: 1.05, L: 1.275, E: 1.0 } },
        { id: 'U5', txt: '0.9D + 1.0E', ref: 'ข้อ 7(3)', f: { D: 0.9, E: 1.0 } }],
      phi: { type: 'strain', c: 0.65, t: 0.90, tLim: 0.003 },
      windNote: 'W ตามกฎกระทรวงใช้ตัวคูณ 1.6 ตรง ๆ (ป้อน W ระดับใช้งาน)',
      cur: '19', cmMin: 0, ver: '19'
    },
    'EIT-OLD': {
      name: 'วสท. 1008-38 / ACI 318-99 (สูตรเดิม 1.4D+1.7L)',
      combos: [
        { id: 'U1', txt: '1.4D + 1.7L', ref: 'ACI 318-99 9.2.1', f: { D: 1.4, L: 1.7 } },
        { id: 'U2', txt: '0.75(1.4D + 1.7L + 1.7W)', ref: '9.2.2', f: { D: 1.05, L: 1.275, W: 1.275 } },
        { id: 'U3', txt: '0.9D + 1.3W', ref: '9.2.2', f: { D: 0.9, W: 1.3 } },
        { id: 'U4', txt: '0.75(1.4D + 1.7L + 1.87E)', ref: '9.2.3', f: { D: 1.05, L: 1.275, E: 1.4025 } },
        { id: 'U5', txt: '0.9D + 1.43E', ref: '9.2.3', f: { D: 0.9, E: 1.43 } }],
      phi: { type: 'aci99', c: 0.70, t: 0.90 },
      windNote: 'W ระดับใช้งาน',
      cur: '08', cmMin: 0.4, ver: '99'
    },
    'ACI318-08': {
      name: 'ACI 318-08',
      combos: [
        { id: 'U1', txt: '1.4D', ref: 'Eq.(9-1)', f: { D: 1.4 } },
        { id: 'U2', txt: '1.2D + 1.6L', ref: 'Eq.(9-2)', f: { D: 1.2, L: 1.6 } },
        { id: 'U3', txt: '1.2D + 0.8W', ref: 'Eq.(9-3)', f: { D: 1.2, W: 0.8 } },
        { id: 'U4', txt: '1.2D + 1.6W + 1.0L', ref: 'Eq.(9-4)', f: { D: 1.2, L: 1.0, W: 1.6 } },
        { id: 'U5', txt: '1.2D + 1.0E + 1.0L', ref: 'Eq.(9-5)', f: { D: 1.2, L: 1.0, E: 1.0 } },
        { id: 'U6', txt: '0.9D + 1.6W', ref: 'Eq.(9-6)', f: { D: 0.9, W: 1.6 } },
        { id: 'U7', txt: '0.9D + 1.0E', ref: 'Eq.(9-7)', f: { D: 0.9, E: 1.0 } }],
      phi: { type: 'strain', c: 0.65, t: 0.90, tLim: 0.005, abs: true },
      windNote: 'W ระดับใช้งาน (ASCE 7-05) — 1.6W',
      cur: '08', cmMin: 0, ver: '08'
    },
    'ACI318-19': {
      name: 'ACI 318-19',
      combos: [
        { id: 'U1', txt: '1.4D', ref: 'Eq.(5.3.1a)', f: { D: 1.4 } },
        { id: 'U2', txt: '1.2D + 1.6L', ref: 'Eq.(5.3.1b)', f: { D: 1.2, L: 1.6 } },
        { id: 'U3', txt: '1.2D + 0.5W', ref: 'Eq.(5.3.1c)', f: { D: 1.2, W: 0.5 } },
        { id: 'U4', txt: '1.2D + 1.0W + 1.0L', ref: 'Eq.(5.3.1d)', f: { D: 1.2, L: 1.0, W: 1.0 } },
        { id: 'U5', txt: '1.2D + 1.0E + 1.0L', ref: 'Eq.(5.3.1e)', f: { D: 1.2, L: 1.0, E: 1.0 } },
        { id: 'U6', txt: '0.9D + 1.0W', ref: 'Eq.(5.3.1f)', f: { D: 0.9, W: 1.0 } },
        { id: 'U7', txt: '0.9D + 1.0E', ref: 'Eq.(5.3.1g)', f: { D: 0.9, E: 1.0 } }],
      phi: { type: 'strain', c: 0.65, t: 0.90, tLim: 0.003 },
      windNote: 'W strength level (ASCE 7-16). ถ้าป้อน W ระดับใช้งาน → คูณ 1.6 ตาม 5.3.5',
      serviceWind: true, cur: '19', cmMin: 0, ver: '19'
    },
    'ACI318-25': {
      name: 'ACI 318-25',
      combos: null, // same as 318-19 (5.3.1)
      phi: { type: 'strain', c: 0.65, t: 0.90, tLim: 0.003, cap25: true },
      windNote: 'W strength level (ASCE 7-22). ถ้าป้อน W ระดับใช้งาน → คูณ 1.6 ตาม 5.3.5',
      serviceWind: true, cur: '19', cmMin: 0, ver: '25'
    }
  };
  CODES['ACI318-25'].combos = CODES['ACI318-19'].combos;

  /* clause references by code version (shown in step-by-step report) */
  const CL = {
    '19': { mod: '6.6.3.1.1', Ec: '19.2.2.1', b1: '22.2.2.4.3', Po: '22.4.2.2', Pmax: '22.4.2.1', phi: '21.2.2',
      lim: '6.2.5.1', Q: '6.6.4.3', k: 'R6.2.5 (Fig. R6.2.5.1)', EI: '6.6.4.4.4', bdns: '6.6.4.4.4 (βdns)', dns: '6.6.4.5.2',
      Cm: '6.6.4.5.3', M2min: '6.6.4.5.4', ds: '6.6.4.6.2', dsLen: '6.6.4.6.4', amp: '6.2.5.3', rho: '10.6.1.1',
      tie: '25.7.2.1', combo: '5.3.1', svcW: '5.3.5', biax: 'R22.4 (Bresler/PCA)' },
    '25': null,
    '08': { mod: '10.10.4.1', Ec: '8.5.1', b1: '10.2.7.3', Po: '10.3.6.2', Pmax: '10.3.6.2', phi: '9.3.2',
      lim: '10.10.1', Q: '10.10.5.2', k: 'R10.10.1 (Fig. R10.10.1.1)', EI: '10.10.6.1', bdns: '10.10.6.2', dns: '10.10.6',
      Cm: '10.10.6.4', M2min: '10.10.6.5', ds: '10.10.7.3–10.10.7.4', dsLen: '10.10.7.4', amp: '10.10.2.1', rho: '10.9.1',
      tie: '7.10.5.2', combo: '9.2.1', svcW: '9.2.1', biax: 'R10.3.6 (Bresler)' },
    '99': { mod: '10.11.1', Ec: '8.5.1', b1: '10.2.7.3', Po: '10.3.5.2', Pmax: '10.3.5.2', phi: '9.3.2.2',
      lim: '10.12.2 / 10.13.2', Q: '10.11.4', k: 'R10.12.1 (Fig. R10.12.1)', EI: '10.12.3', bdns: '10.0 (βd)', dns: '10.12.3',
      Cm: '10.12.3.1', M2min: '10.12.3.2', ds: '10.13.4.2–10.13.4.3', dsLen: '10.13.5', amp: '— (318-99 ไม่มี; แสดงเพื่อเปรียบเทียบ)', rho: '10.9.1',
      tie: '7.10.5.2', combo: '9.2', svcW: '9.2', biax: 'R10.3.6 (Bresler)' }
  };
  CL['25'] = Object.assign({}, CL['19'], { phi: '21.2.2 + 21.2.2.3 (φ cap ใหม่ 318-25)' });

  /* ------------------------------------------------------------------
   * 2. SMALL MATH HELPERS
   * ------------------------------------------------------------------ */
  function solveLin(A, b) {            // Gauss elimination, partial pivoting (A: array of rows)
    const n = b.length, M = A.map((r, i) => r.concat([b[i]]));
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-12) throw new Error('Stiffness matrix singular (โครงสร้างไม่เสถียร — ตรวจจุดรองรับ/คาน)');
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = c + 1; r < n; r++) {
        const f = M[r][c] / M[c][c]; if (!f) continue;
        for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    const x = new Array(n).fill(0);
    for (let r = n - 1; r >= 0; r--) {
      let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
      x[r] = s / M[r][r];
    }
    return x;
  }
  function bisect(f, lo, hi, it = 200) {
    let flo = f(lo);
    for (let i = 0; i < it; i++) {
      const mid = (lo + hi) / 2, fm = f(mid);
      if (flo * fm <= 0) hi = mid; else { lo = mid; flo = fm; }
    }
    return (lo + hi) / 2;
  }

  /* ------------------------------------------------------------------
   * 3. EFFECTIVE LENGTH FACTOR k (alignment chart equations, R6.2.5)
   * ------------------------------------------------------------------ */
  // ψ clamped to [1e-4, 1e6]: ψ = 0 (fully fixed) makes the equations singular (0/0) — v1.3 fix
  const psiC = p => Math.max(1e-4, Math.min(isFinite(p) ? p : 1e6, 1e6));
  function kNonsway(pa, pb) {
    pa = psiC(pa); pb = psiC(pb);
    const f = k => { const x = PI / k; return (pa * pb / 4) * x * x + (pa + pb) / 2 * (1 - x / Math.tan(x)) + 2 * Math.tan(x / 2) / x - 1; };
    return bisect(f, 0.5 + 1e-9, 1 - 1e-9);
  }
  function kSway(pa, pb) {
    pa = psiC(pa); pb = psiC(pb);
    const f = k => { const x = PI / k; return (pa * pb * x * x - 36) / (6 * (pa + pb)) - x / Math.tan(x); };
    return bisect(f, 1 + 1e-9, 20.0);
  }

  /* ------------------------------------------------------------------
   * 4. MATERIAL
   * ------------------------------------------------------------------ */
  const Ec = fc => 15100 * Math.sqrt(fc);                     // ksc (= 4700√f'c MPa)
  const beta1 = fc => fc <= 280 ? 0.85 : Math.max(0.65, 0.85 - 0.05 * (fc - 280) / 70);

  /* ------------------------------------------------------------------
   * 5. 2D FRAME MODEL + DIRECT STIFFNESS ANALYSIS
   *    Grid: model.grid.x = spans along X (m) → X grid lines i = 0..n
   *          model.grid.y = spans along Y (m) → Y grid lines j = 0..m
   *    X-frame on Y-line j : columns (i, j) for all i, beams along X
   *    Y-frame on X-line i : columns (i, j) for all j, beams along Y
   *    frame = { grid, beams:[{on,b,h,wD,wL}] per level, W:[t/level], E:[t/level],
   *              wcol:{W,E (t/m), line}, nodal:[{line,level,case,Fx,Fy}], colSelfWt }
   *    Units converted here: m->cm, t->kg, t/m->kg/cm
   * ------------------------------------------------------------------ */
  const colAt = (model, i, j) => model.columns.find(c => +c.i === +i && +c.j === +j);
  function buildFrame(model, dir, fr) {
    const spans = dir === 'X' ? model.grid.x : model.grid.y;
    const H = [0]; model.storeys.forEach(h => H.push(H[H.length - 1] + h * 100));
    const X = [0]; spans.forEach(s => X.push(X[X.length - 1] + s * 100));
    const nL = X.length, nV = H.length;
    const nodes = [], nid = (i, j) => j * nL + i;
    for (let j = 0; j < nV; j++) for (let i = 0; i < nL; i++) nodes.push([X[i], H[j]]);
    const mem = [];
    for (let i = 0; i < nL; i++) {
      const c = dir === 'X' ? colAt(model, i, fr.grid) : colAt(model, fr.grid, i);
      const cx = c ? c.cx : model.col.cx, cy = c ? c.cy : model.col.cy;
      const depth = dir === 'X' ? cx : cy, width = dir === 'X' ? cy : cx;
      for (let j = 0; j < nV - 1; j++)
        mem.push({ n1: nid(i, j), n2: nid(i, j + 1), kind: 'col', line: i, storey: j + 1, b: width, h: depth,
          A: cx * cy, Ig: width * depth ** 3 / 12, mod: model.opt.modCol });
    }
    for (let j = 1; j < nV; j++) {
      const bm = fr.beams[j - 1];
      if (!bm || !bm.on) continue;
      for (let i = 0; i < nL - 1; i++)
        mem.push({ n1: nid(i, j), n2: nid(i + 1, j), kind: 'beam', level: j, bay: i, b: bm.b, h: bm.h,
          A: bm.b * bm.h, Ig: bm.b * bm.h ** 3 / 12, mod: model.opt.modBeam });
    }
    mem.forEach(m => { m.I = m.mod * m.Ig; });
    const fixed = []; for (let i = 0; i < nL; i++) fixed.push(nid(i, 0));
    return { dir, fr, spans, H, X, nL, nV, nodes, nid, mem, fixed };
  }

  function geom(F, m) {
    const [x1, y1] = F.nodes[m.n1], [x2, y2] = F.nodes[m.n2];
    const L = Math.hypot(x2 - x1, y2 - y1); return { L, c: (x2 - x1) / L, s: (y2 - y1) / L };
  }
  function kLocal(E, A, I, L) {
    const a = E * A / L, b = 12 * E * I / L ** 3, c = 6 * E * I / L ** 2, d = 4 * E * I / L, e = 2 * E * I / L;
    return [[a, 0, 0, -a, 0, 0], [0, b, c, 0, -b, c], [0, c, d, 0, -c, e],
      [-a, 0, 0, a, 0, 0], [0, -b, -c, 0, b, -c], [0, c, e, 0, -c, d]];
  }
  function Tm(c, s) {
    const t = Array.from({ length: 6 }, () => new Array(6).fill(0));
    [[0, 0], [3, 3]].forEach(([o]) => { t[o][o] = c; t[o][o + 1] = s; t[o + 1][o] = -s; t[o + 1][o + 1] = c; t[o + 2][o + 2] = 1; });
    return t;
  }
  const mv = (M, v) => M.map(r => r.reduce((s, x, i) => s + x * v[i], 0));
  const mT = M => M[0].map((_, i) => M.map(r => r[i]));
  const mm = (A, B) => A.map(r => B[0].map((_, j) => r.reduce((s, x, k) => s + x * B[k][j], 0)));
  // fixed-end reactions (local) for uniform load q in local y (kg/cm)
  const fefUDL = (q, L) => [0, -q * L / 2, -q * L * L / 12, 0, -q * L / 2, q * L * L / 12];

  /* loads of one generic case ('D','L','W','E') on frame F */
  function caseLoads(model, F, cs) {
    const g = model.mat.gc * 1e-6;                         // kg/cm3
    const fr = F.fr, nodal = new Array(3 * F.nodes.length).fill(0), fem = {};
    F.mem.forEach((m, k) => {
      const { L } = geom(F, m);
      if (m.kind === 'beam') {
        const bm = fr.beams[m.level - 1];
        let w = 0;                                          // kg/cm downward
        if (cs === 'D') w = m.b * m.h * g + bm.wD * 10;      // self weight + superimposed (t/m -> kg/cm = x10)
        if (cs === 'L') w = bm.wL * 10;
        if (w) fem[k] = fefUDL(-w, L);
      } else {
        if (cs === 'D' && fr.colSelfWt) {                   // column self weight as axial distributed load
          const w = m.A * g; fem[k] = [w * L / 2, 0, 0, w * L / 2, 0, 0];
        }
        const wc = fr.wcol && fr.wcol[cs];
        if ((cs === 'W' || cs === 'E') && wc && m.line === +fr.wcol.line) {
          fem[k] = fefUDL(-wc * 10, L);                       // global +X = local -y for vertical member
          m.transverse = m.transverse || {}; m.transverse[cs] = true;
        }
      }
    });
    if ((cs === 'W' || cs === 'E') && fr[cs]) fr[cs].forEach((P, j) => { if (P) nodal[3 * F.nid(0, j + 1)] += P * 1000; });
    (fr.nodal || []).forEach(n => {
      if (n.case !== cs) return;
      const d = 3 * F.nid(n.line, n.level);
      nodal[d] += (n.Fx || 0) * 1000; nodal[d + 1] -= (n.Fy || 0) * 1000;   // Fy input = downward (t)
    });
    return { nodal, fem };
  }

  function analyse(model, F, cs) {
    const E = Ec(model.mat.fc), nd = 3 * F.nodes.length;
    const { nodal, fem } = caseLoads(model, F, cs);
    const K = Array.from({ length: nd }, () => new Array(nd).fill(0)), Fv = nodal.slice();
    const loc = F.mem.map((m, k) => {
      const { L, c, s } = geom(F, m), t = Tm(c, s), kl = kLocal(E, m.A, m.I, L);
      const kg = mm(mm(mT(t), kl), t);
      const dofs = [3 * m.n1, 3 * m.n1 + 1, 3 * m.n1 + 2, 3 * m.n2, 3 * m.n2 + 1, 3 * m.n2 + 2];
      dofs.forEach((a, i) => dofs.forEach((b, j) => { K[a][b] += kg[i][j]; }));
      if (fem[k]) { const g = mv(mT(t), fem[k]); dofs.forEach((a, i) => { Fv[a] -= g[i]; }); }
      return { t, kl, dofs };
    });
    const restr = new Set(); F.fixed.forEach(n => [0, 1, 2].forEach(i => restr.add(3 * n + i)));
    const free = []; for (let d = 0; d < nd; d++) if (!restr.has(d)) free.push(d);
    const Uf = solveLin(free.map(a => free.map(b => K[a][b])), free.map(a => Fv[a]));
    const U = new Array(nd).fill(0); free.forEach((d, i) => { U[d] = Uf[i]; });
    const res = F.mem.map((m, k) => {
      const { t, kl, dofs } = loc[k];
      const f = mv(kl, mv(t, dofs.map(d => U[d])));
      return fem[k] ? f.map((v, i) => v + fem[k][i]) : f;   // local end forces [N1,V1,M1,N2,V2,M2]
    });
    return { U, res };
  }

  /* ------------------------------------------------------------------
   * 6. SECTION — rectangular; any NA angle; bars may have different sizes
   *    u along X (size cx), v along Y (size cy)
   *    col.rebar = { type:'perim', nX, nY, dbc, dbx, dby }   (cm)
   *       nX  = bars on each face parallel to X (incl. corners), intermediates size dbx
   *       nY  = bars on each face parallel to Y (incl. corners), intermediates size dby
   *       dbc = corner bar size
   *    or { type:'custom', list:'u,v,DB(mm)' lines (u,v cm from centre) }
   * ------------------------------------------------------------------ */
  const barA = db => PI * db * db / 4;
  function makeSection(col, mat) {
    const rb = col.rebar, dt = col.dt, cv = col.cover, cx = col.cx, cy = col.cy, bars = [];
    if (rb.type === 'custom') {
      String(rb.list || '').split(/\n|;/).forEach(l => {
        const p = l.split(/[,\s]+/).filter(Boolean).map(Number);
        if (p.length >= 3 && p.every(isFinite)) bars.push({ u: p[0], v: p[1], db: p[2] / 10, A: barA(p[2] / 10) });
      });
    } else {
      const dpc = cv + dt + rb.dbc / 2, ux = cx / 2 - dpc, vy = cy / 2 - dpc;
      [[1, 1], [-1, 1], [1, -1], [-1, -1]].forEach(([a, b]) => bars.push({ u: a * ux, v: b * vy, db: rb.dbc, A: barA(rb.dbc), corner: true }));
      const vx = cy / 2 - (cv + dt + rb.dbx / 2), uy = cx / 2 - (cv + dt + rb.dby / 2);
      for (let i = 1; i < rb.nX - 1; i++) { const u = -ux + 2 * ux * i / (rb.nX - 1); [1, -1].forEach(s => bars.push({ u, v: s * vx, db: rb.dbx, A: barA(rb.dbx) })); }
      for (let i = 1; i < rb.nY - 1; i++) { const v = -vy + 2 * vy * i / (rb.nY - 1); [1, -1].forEach(s => bars.push({ u: s * uy, v, db: rb.dby, A: barA(rb.dby) })); }
    }
    const Ast = bars.reduce((s, b) => s + b.A, 0), Ag = cx * cy;
    const Po = 0.85 * mat.fc * (Ag - Ast) + mat.fy * Ast;
    const IseX = bars.reduce((s, b) => s + b.A * b.u ** 2, 0), IseY = bars.reduce((s, b) => s + b.A * b.v ** 2, 0);
    // label e.g. "4-DB25 + 4-DB20"
    const cnt = {}; bars.forEach(b => { const k = Math.round(b.db * 10); cnt[k] = (cnt[k] || 0) + 1; });
    const label = Object.keys(cnt).sort((a, b) => b - a).map(k => `${cnt[k]}-DB${k}`).join(' + ') || '(ไม่มีเหล็ก)';
    const dbs = bars.map(b => b.db), dbMax = Math.max(...dbs, 0), dbMin = Math.min(...dbs, 99);
    const dp = rb.type === 'custom' ? cv + dt + dbMax / 2 : cv + dt + rb.dbc / 2;
    // clear spacing between adjacent bars on each face (perimeter only)
    let sMinX = null, sMinY = null, sMaxX = null, sMaxY = null;
    if (rb.type !== 'custom') {
      const ux = cx / 2 - dp, vy = cy / 2 - dp;
      const cX = 2 * ux / (rb.nX - 1), cY = 2 * vy / (rb.nY - 1);
      const dX = rb.nX > 2 ? Math.max(rb.dbc, rb.dbx) : rb.dbc, dY = rb.nY > 2 ? Math.max(rb.dbc, rb.dby) : rb.dbc;
      sMinX = cX - dX; sMinY = cY - dY; sMaxX = cX; sMaxY = cY;
    }
    return { cx, cy, bars, dp, Ast, Ag, Po, IseX, IseY, nbar: bars.length, label, dbMax, dbMin, dt, cover: cv,
      sMinX, sMinY, sMaxX, sMaxY, rebar: rb, fc: mat.fc, fy: mat.fy, Es: mat.Es };
  }
  /* detailing checks: ρg 1–8 %, clear spacing ≥ max(4 cm, 1.5db), c/c ≤ smax */
  function detailing(sec, smax = 30) {
    const out = [], rho = sec.Ast / sec.Ag, need = Math.max(4, 1.5 * sec.dbMax);
    if (rho < 0.01) out.push(`ρg = ${(rho * 100).toFixed(2)}% < 1%`);
    if (rho > 0.08) out.push(`ρg = ${(rho * 100).toFixed(2)}% > 8%`);
    if (sec.sMinX != null) {
      if (sec.sMinX < need) out.push(`ระยะช่องว่างเหล็กด้าน X = ${sec.sMinX.toFixed(1)} < ${need.toFixed(1)} ซม.`);
      if (sec.sMinY < need) out.push(`ระยะช่องว่างเหล็กด้าน Y = ${sec.sMinY.toFixed(1)} < ${need.toFixed(1)} ซม.`);
      if (sec.sMaxX > smax) out.push(`ระยะเรียงเหล็กด้าน X = ${sec.sMaxX.toFixed(1)} > ${smax} ซม.`);
      if (sec.sMaxY > smax) out.push(`ระยะเรียงเหล็กด้าน Y = ${sec.sMaxY.toFixed(1)} > ${smax} ซม.`);
    }
    if (sec.nbar < 4) out.push('เหล็กยืนน้อยกว่า 4 เส้น');
    return out;
  }

  /* clip rectangle by half-plane n·p >= s ; return area & centroid */
  function clipRect(cx, cy, n, s) {
    const P = [[-cx / 2, -cy / 2], [cx / 2, -cy / 2], [cx / 2, cy / 2], [-cx / 2, cy / 2]], out = [];
    for (let i = 0; i < 4; i++) {
      const a = P[i], b = P[(i + 1) % 4];
      const da = n[0] * a[0] + n[1] * a[1] - s, db = n[0] * b[0] + n[1] * b[1] - s;
      if (da >= 0) out.push(a);
      if (da * db < 0) { const t = da / (da - db); out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]); }
    }
    if (out.length < 3) return { A: 0, u: 0, v: 0 };
    let A = 0, U = 0, V = 0;
    for (let i = 0; i < out.length; i++) {
      const [x1, y1] = out[i], [x2, y2] = out[(i + 1) % out.length], cr = x1 * y2 - x2 * y1;
      A += cr; U += (x1 + x2) * cr; V += (y1 + y2) * cr;
    }
    A /= 2; return { A: Math.abs(A), u: U / (6 * A), v: V / (6 * A) };
  }

  /* nominal point for NA angle th (rad; 0 = compression on +u, i.e. bending from X-frame) and depth c */
  function nominal(sec, th, c) {
    const n = [Math.cos(th), Math.sin(th)], fc = sec.fc, fy = sec.fy, Es = sec.Es;
    const corners = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => a * n[0] * sec.cx / 2 + b * n[1] * sec.cy / 2);
    const dmax = Math.max(...corners), dmin = Math.min(...corners), D = dmax - dmin;
    const a = Math.min(beta1(fc) * c, D);
    const cz = clipRect(sec.cx, sec.cy, n, dmax - a);
    let P = 0.85 * fc * cz.A, MX = P * cz.u, MY = P * cz.v, dt = 0;
    sec.bars.forEach(b => {
      const d = dmax - (n[0] * b.u + n[1] * b.v); dt = Math.max(dt, d);
      let fs = Math.max(-fy, Math.min(fy, Es * 0.003 * (c - d) / c));
      if (d < a) fs -= 0.85 * fc;                           // displaced concrete
      P += fs * b.A; MX += fs * b.A * b.u; MY += fs * b.A * b.v;
    });
    const et = 0.003 * (dt - c) / c;
    return { c, P, MX, MY, et, dt, D };
  }
  /* strength reduction factor */
  function phiOf(code, sec, pt, th) {
    const ph = code.phi, ety = sec.fy / sec.Es;
    if (ph.type === 'aci99') {                              // ACI 318-99 9.3.2.2
      if (pt.P <= 0) return ph.t;
      const cb = 0.003 * pt.dt / (0.003 + ety), Pb = nominal(sec, th, cb).P;
      const lim = Math.min(0.10 * sec.fc * sec.Ag, ph.c * Pb), x = ph.c * pt.P;
      return x < lim ? ph.t - (ph.t - ph.c) * x / lim : ph.c;
    }
    const lo = ety, hi = ph.abs ? ph.tLim : ety + ph.tLim;
    let phi = pt.et <= lo ? ph.c : pt.et >= hi ? ph.t : ph.c + (ph.t - ph.c) * (pt.et - lo) / (hi - lo);
    if (ph.cap25) {                                         // ACI 318-25 21.2.2.3 cap
      const cb = 0.003 * pt.dt / (0.003 + ety), Pb = nominal(sec, th, cb).P, P1 = 0.10 * sec.fc * sec.Ag;
      if (pt.P >= P1 && pt.P <= Pb && Pb > P1) phi = Math.min(phi, ph.t + (ph.c - ph.t) * (pt.P - P1) / (Pb - P1));
    }
    return phi;
  }

  /* full interaction curve at angle th: array of {c,P,M(resultant along th),MX,MY,phi,phiP,phiM...} */
  function curve(code, sec, th, n = 260) {
    const D = nominal(sec, th, 1).D, pts = [];
    const phiPmax = code.phi.c * 0.80 * sec.Po;
    // pure tension
    pts.push({ c: 0, P: -sec.fy * sec.Ast, MX: 0, MY: 0, et: 1, phi: code.phi.t });
    for (let i = 1; i <= n; i++) {
      const c = i <= n * 0.8 ? D * 1.2 * (i / (n * 0.8)) ** 1.6 : D * 1.2 + (i - n * 0.8) / (n * 0.2) * D * 6;
      const p = nominal(sec, th, c); p.phi = phiOf(code, sec, p, th); pts.push(p);
    }
    pts.push({ c: 1e9, P: sec.Po, MX: 0, MY: 0, et: -0.003, phi: code.phi.c });
    pts.forEach(p => {
      p.M = Math.hypot(p.MX, p.MY); p.phiP = Math.min(p.phi * p.P, phiPmax); p.phiM = p.phi * p.M;
      p.phiMX = p.phi * p.MX; p.phiMY = p.phi * p.MY;
    });
    return { pts, phiPmax, Po: sec.Po };
  }

  /* design moment capacity at axial Pu on curve (max over crossings) */
  function capAt(cv, Pu) {
    if (Pu > cv.phiPmax) return null;
    let best = null; const p = cv.pts;
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i].phi * p[i].P, b = p[i + 1].phi * p[i + 1].P;
      if ((a - Pu) * (b - Pu) <= 0 && a !== b) {
        const t = (Pu - a) / (b - a), L = (k) => p[i][k] + t * (p[i + 1][k] - p[i][k]);
        const r = { phiM: L('phiM'), phiMX: L('phiMX'), phiMY: L('phiMY'), c: L('c'), phi: L('phi'), et: L('et'), Mn: L('M'), Pn: L('P') };
        if (!best || r.phiM > best.phiM) best = r;
      }
    }
    return best;
  }

  /* axial capacity at eccentricity e = M/P on curve (for Bresler reciprocal) */
  function capAtEcc(cv, e) {
    const p = cv.pts;
    for (let i = p.length - 1; i > 0; i--) {                // from pure compression downward
      const P1 = Math.min(p[i].phi * p[i].P, cv.phiPmax), P0 = Math.min(p[i - 1].phi * p[i - 1].P, cv.phiPmax);
      const e1 = P1 > 0 ? p[i].phiM / P1 : 1e9, e0 = P0 > 0 ? p[i - 1].phiM / P0 : 1e9;
      if (e >= e1 && e <= e0) { const t = (e - e1) / (e0 - e1 || 1); return P1 + t * (P0 - P1); }
    }
    return 0;
  }

  /* exact Mx-My contour at Pu (rotate neutral axis 0..90°) */
  function contourAt(code, sec, Pu, nA = 46) {
    const out = [];
    for (let i = 0; i < nA; i++) {
      const th = (PI / 2) * i / (nA - 1), cv = curve(code, sec, th, 200), r = capAt(cv, Pu);
      if (r) out.push({ th, MX: Math.abs(r.phiMX), MY: Math.abs(r.phiMY) });
    }
    return out;
  }
  function contourRatio(cont, MX, MY) {
    const ang = Math.atan2(Math.abs(MY), Math.abs(MX)), R = Math.hypot(MX, MY);
    if (!cont.length) return Infinity;
    const A = cont.map(p => Math.atan2(p.MY, p.MX));
    for (let i = 0; i < cont.length - 1; i++) {
      const a0 = Math.min(A[i], A[i + 1]), a1 = Math.max(A[i], A[i + 1]);
      if (ang >= a0 - 1e-9 && ang <= a1 + 1e-9) {
        // intersect ray with segment
        const p = cont[i], q = cont[i + 1], dx = q.MX - p.MX, dy = q.MY - p.MY, cs = Math.cos(ang), sn = Math.sin(ang);
        const den = cs * dy - sn * dx; if (Math.abs(den) < 1e-12) continue;
        const t = (p.MX * dy - p.MY * dx) / den;
        return t > 0 ? R / t : Infinity;
      }
    }
    return Infinity;
  }

  /* ------------------------------------------------------------------
   * 7. COMBINATIONS — expand generic W/E into directions and ± signs
   * ------------------------------------------------------------------ */
  function expandCombos(model) {
    const code = CODES[model.code], list = model.combos || code.combos, out = [];
    const wMul = (code.serviceWind && model.windService) ? 1.6 : 1.0;   // ACI 318-19/25 5.3.5
    list.forEach(cb => {
      const f = cb.f, lat = f.W ? 'W' : f.E ? 'E' : null;
      if (!lat) { out.push({ id: cb.id, txt: cb.txt, ref: cb.ref, base: cb, f: { D: f.D || 0, L: f.L || 0 }, lat: null }); return; }
      const fac = lat === 'W' ? f.W * wMul : f.E;
      ['X', 'Y'].forEach(dir => {
        const frs = dir === 'X' ? model.framesX : model.framesY;
        const has = frs.some(fr => (fr[lat] || []).some(v => v) || (fr.wcol && fr.wcol[lat]) || (fr.nodal || []).some(n => n.case === lat));
        if (!has) return;
        [1, -1].forEach(sg => out.push({
          id: `${cb.id}-${lat}${dir}${sg > 0 ? '+' : '−'}`, txt: cb.txt + (wMul !== 1 && lat === 'W' ? ` (W×1.6 → ${(f.W * 1.6).toFixed(2)}W)` : ''),
          ref: cb.ref, base: cb, f: { D: f.D || 0, L: f.L || 0 }, lat, dir, latF: fac * sg
        }));
      });
    });
    return out;
  }

  /* ------------------------------------------------------------------
   * 8. ANALYSIS STAGE (independent of reinforcement)
   *    prep(model) → frames analysed for D, L, W, E; ψ, k, segments;
   *    story stability Q / δs for every combination and every frame.
   * ------------------------------------------------------------------ */
  function analyseFrame(model, dir, fr, E) {
    const o = model.opt, nSt = model.storeys.length;
    const F = buildFrame(model, dir, fr), A = {};
    ['D', 'L', 'W', 'E'].forEach(cs => { A[cs] = analyse(model, F, cs); });
    const colIdx = {}; F.mem.forEach((m, k) => { if (m.kind === 'col') colIdx[m.line + '_' + m.storey] = k; });
    const colOf = (line, st) => colIdx[line + '_' + st];
    const braced = j => !!(fr.beams[j - 1] && fr.beams[j - 1].on && F.nL > 1);
    const bounds = [0]; for (let j = 1; j < nSt; j++) if (braced(j)) bounds.push(j); bounds.push(nSt);
    const segs = [];
    for (let s = 0; s < bounds.length - 1; s++) {
      const a = bounds[s], b = bounds[s + 1], top = braced(b);
      const lc = F.H[b] - F.H[a], lu = lc - (top ? fr.beams[b - 1].h : 0);
      segs.push({ a, b, lc, lu, cant: !top, storeys: Array.from({ length: b - a }, (_, i) => a + i + 1) });
    }
    const spanCm = F.X.slice(1).map((x, q) => x - F.X[q]);
    const psiAt = (i, j) => {                                // ψ at joint (6.6.3.1.1 stiffness)
      if (j === 0) return { psi: o.psiBase, base: true };
      if (!braced(j)) return { psi: Infinity, free: true };
      let num = 0, den = 0;
      F.mem.forEach(m => {
        if (m.kind === 'col' && m.line === i && (m.storey === j || m.storey === j + 1)) num += E * m.I / (F.H[m.storey] - F.H[m.storey - 1]);
        if (m.kind === 'beam' && m.level === j && (m.bay === i || m.bay === i - 1)) den += E * m.I / spanCm[m.bay];
      });
      return { psi: num / den, num, den };
    };
    segs.forEach(sg => {
      sg.lines = [];
      for (let i = 0; i < F.nL; i++) {
        const m = F.mem[colOf(i, sg.storeys[0])];
        const pA = psiAt(i, sg.b), pB = psiAt(i, sg.a);
        const ks = kSway(pA.psi, pB.psi), kns = kNonsway(pA.psi, pB.psi);
        const EIs = 0.4 * E * m.Ig;                          // βds = 0 (lateral load not sustained)
        sg.lines.push({ line: i, psiA: pA, psiB: pB, ks, kns, EIs, Pc: PI ** 2 * EIs / (ks * sg.lu) ** 2, Ig: m.Ig, h: m.h });
      }
    });
    const drift = (cs, line) => F.H.map((_, j) => A[cs].U[3 * F.nid(line, j)]);
    return { dir, F, A, segs, colOf, braced, drift };
  }

  function prep(model) {
    const code = CODES[model.code], mat = model.mat, E = Ec(mat.fc), o = model.opt;
    const AN = { X: model.framesX.map(fr => analyseFrame(model, 'X', fr, E)), Y: model.framesY.map(fr => analyseFrame(model, 'Y', fr, E)) };
    const find = (dir, grid) => AN[dir].find(f => +f.F.fr.grid === +grid) || null;
    const combos = expandCombos(model);
    // axial (compression +) of orthogonal frame at the same physical column
    const ortho = (FR, line, cs, st, mode) => {
      const of = find(FR.dir === 'X' ? 'Y' : 'X', line); if (!of) return 0;
      const k = of.colOf(+FR.F.fr.grid, st); if (k == null) return 0;
      const r = of.A[cs].res[k]; return mode === 'mid' ? (r[0] - r[3]) / 2 : r[0];
    };
    // story stability per combo / direction / frame / segment
    const STAB = combos.map(cb => {
      const fac = (dir, cs) => cs === 'D' || cs === 'L' ? cb.f[cs] : (cb.lat === cs && cb.dir === dir ? cb.latF : 0);
      const out = { X: [], Y: [] };
      ['X', 'Y'].forEach(dir => AN[dir].forEach(FR => {
        out[dir].push(FR.segs.map(sg => {
          let sumPu = 0, sumPc = 0, Vus = 0; const parts = [], st0 = sg.storeys[0], mode = sg.storeys.length === 1 ? 'mid' : 'bot';
          sg.lines.forEach(ln => {
            const k = FR.colOf(ln.line, st0); let P = 0, V = 0;
            ['D', 'L', 'W', 'E'].forEach(cs => {
              const f = fac(dir, cs); if (!f) return;
              const rr = FR.A[cs].res[k];
              P += f * (mode === 'mid' ? (rr[0] - rr[3]) / 2 : rr[0]);
              if (cs === 'W' || cs === 'E') V += f * (rr[1] - rr[4]) / 2;
              if (cs === 'D' || cs === 'L') P += f * ortho(FR, ln.line, cs, st0, mode);
            });
            sumPu += P; sumPc += ln.Pc; Vus += V;
            parts.push({ line: ln.line, P, Pc: ln.Pc, k: ln.ks, psiA: ln.psiA.psi, psiB: ln.psiB.psi });
          });
          Vus = Math.abs(Vus);
          const latCs = cb.dir === dir ? cb.lat : null;
          // Δo: average lateral drift of the frame lines (rigid floor)
          let d0 = 0;
          if (latCs) { let s = 0; sg.lines.forEach(ln => { const dr = FR.drift(latCs, ln.line); s += dr[sg.b] - dr[sg.a]; }); d0 = Math.abs(cb.latF * s / sg.lines.length); }
          const Q = Vus > 0 ? sumPu * d0 / (Vus * sg.lc) : 0;
          const dsA = Q < 1 ? Math.max(1, 1 / (1 - Q)) : Infinity;
          const dsB = sumPu < 0.75 * sumPc ? Math.max(1, 1 / (1 - sumPu / (0.75 * sumPc))) : Infinity;
          const sway = Q > 0.05 || sg.cant;
          let ds = 1, dsM = '-';
          if (sway) {
            if (o.dsMethod === 'a' && !sg.cant) { ds = dsA; dsM = 'a'; }
            else if (o.dsMethod === 'auto' && !sg.cant && dsA <= 1.5) { ds = dsA; dsM = 'a'; }
            else { ds = dsB; dsM = 'b'; }
          }
          return { sg, sumPu, sumPc, Vus, d0, Q, dsA, dsB, sway, ds, dsM, parts };
        }));
      }));
      return out;
    });
    return { model, code, ver: code.ver, cl: CL[code.ver], E, b1: beta1(mat.fc), AN, find, combos, STAB };
  }

  /* ------------------------------------------------------------------
   * 9. DESIGN STAGE — one column (i, j) with its reinforcement
   * ------------------------------------------------------------------ */
  function designColumn(P, col, opts = {}) {
    const model = P.model, code = P.code, mat = model.mat, o = model.opt, nSt = model.storeys.length;
    const sec = makeSection(col, mat);
    const FRS = { X: P.find('X', col.j), Y: P.find('Y', col.i) }, DL = { X: +col.i, Y: +col.j };
    const R = { col, sec, code, cl: P.cl, ver: P.ver, E: P.E, b1: P.b1, FRS, DL, combos: [], warnings: [] };
    if (!FRS.X && !FRS.Y) { R.error = `เสา ${col.name}: ไม่มี frame ทั้งแกน X (แนว y=${col.j}) และแกน Y (แนว x=${col.i})`; return R; }
    ['X', 'Y'].forEach(d => { if (!FRS[d]) R.warnings.push(`ไม่มี Frame ${d} ผ่านเสานี้ → ทิศ ${d} คิดเป็นเสายึดรั้ง (nonsway) k = 1.0, lu = ความสูงชั้น, M = M2,min (แบบหนังสือ v1)`); });
    const Pcase = (cs, st, end) => {                         // compression +, kg ; end 0 = bottom, 1 = top
      let s = 0;
      ['X', 'Y'].forEach(d => { const FR = FRS[d]; if (!FR) return; const r = FR.A[cs].res[FR.colOf(DL[d], st)]; s += end === 0 ? r[0] : -r[3]; });
      return s;
    };
    R.takedown = [];
    for (let st = 1; st <= nSt; st++) {
      const row = { st };
      ['D', 'L'].forEach(cs => {
        row[cs] = Pcase(cs, st, 0);
        row[cs + 'X'] = FRS.X ? FRS.X.A[cs].res[FRS.X.colOf(DL.X, st)][0] : 0;
        row[cs + 'Y'] = FRS.Y ? FRS.Y.A[cs].res[FRS.Y.colOf(DL.Y, st)][0] : 0;
      });
      R.takedown.push(row);
    }
    const curves = { X: curve(code, sec, 0), Y: curve(code, sec, PI / 2) };
    R.curves = curves;
    const r = { X: 0.30 * sec.cx, Y: 0.30 * sec.cy };       // radius of gyration rect. (6.2.5.2)
    const Hc = [0]; model.storeys.forEach(h => Hc.push(Hc[Hc.length - 1] + h * 100));

    P.combos.forEach((cb, ci) => {
      const C = { cb, dirs: {}, rows: [] };
      const fac = (dir, cs) => cs === 'D' || cs === 'L' ? cb.f[cs] : (cb.lat === cs && cb.dir === dir ? cb.latF : 0);
      ['X', 'Y'].forEach(d => { C.dirs[d] = FRS[d] ? P.STAB[ci][d][P.AN[d].indexOf(FRS[d])] : null; });
      for (let st = 1; st <= nSt; st++) {
        let Pu = 0, PuD = 0;
        ['D', 'L'].forEach(cs => { const f = cb.f[cs]; if (f) { Pu += f * Pcase(cs, st, 0); if (cs === 'D') PuD += f * Pcase(cs, st, 0); } });
        const row = { st, Pu, PuD, bdns: Pu > 0 ? PuD / Pu : 0, dir: {} };
        ['X', 'Y'].forEach(dir => {
          const FR = FRS[dir];
          const h = dir === 'X' ? sec.cx : sec.cy, Ig = dir === 'X' ? sec.cy * sec.cx ** 3 / 12 : sec.cx * sec.cy ** 3 / 12;
          const Ise = dir === 'X' ? sec.IseX : sec.IseY;
          const EIns = o.EI === 'b' ? (0.2 * P.E * Ig + mat.Es * Ise) / (1 + row.bdns) : 0.4 * P.E * Ig / (1 + row.bdns);
          const M2min = Pu * (1.5 + 0.03 * h);              // (15 + 0.03h) mm → (1.5 + 0.03h) cm
          if (!FR) {                                         // no frame: braced, k = 1, lu = storey height, M = M2,min
            const lu = Hc[st] - Hc[st - 1], Pc = PI ** 2 * EIns / lu ** 2;
            const dns = Pu < 0.75 * Pc ? Math.max(1, 1 / (1 - Pu / (0.75 * Pc))) : Infinity;
            const Mc = isFinite(dns) ? dns * M2min : Infinity;
            row.dir[dir] = { noFrame: true, h, Ig, Ise, Mns: [0, 0], Ms: [0, 0], ds: 1, sway: false, cant: false, Mends: [0, 0], Mfirst: [0, 0], M1: 0, M2: 0, ratio: 0,
              M2first: 0, M2min, lu, kns: 1, ks: 1, EIns, Pc, Cm: 1, transverse: false, dns, Mc, klrN: lu / r[dir], klrS: lu / r[dir], limN: 34, amp: Mc / M2min, r: r[dir] };
            return;
          }
          const F = FR.F, dl = DL[dir], k = FR.colOf(dl, st), m = F.mem[k];
          const stab = C.dirs[dir].find(s => s.sg.storeys.includes(st)), sg = stab.sg;
          const Mns = [0, 0], Ms = [0, 0]; let transverse = false;
          ['D', 'L', 'W', 'E'].forEach(cs => {
            const f = fac(dir, cs); if (!f) return;
            const rr = FR.A[cs].res[k];
            const tgt = (cs === 'W' || cs === 'E') ? Ms : Mns;
            tgt[0] += f * rr[2]; tgt[1] += f * rr[5];
            if ((cs === 'W' || cs === 'E') && m.transverse && m.transverse[cs]) transverse = true;
          });
          const ds = stab.ds;
          [Mns, Ms].forEach(v => { for (let q = 0; q < 2; q++) if (Math.abs(v[q]) < 1e-3) v[q] = 0; });   // clear round-off
          const dsF = isFinite(ds) ? ds : 1e9;
          const Mends = [Mns[0] + dsF * Ms[0], Mns[1] + dsF * Ms[1]];
          const Mfirst = [Mns[0] + Ms[0], Mns[1] + Ms[1]];
          const i2 = Math.abs(Mends[0]) >= Math.abs(Mends[1]) ? 0 : 1;
          const M2 = Math.abs(Mends[i2]), M1 = Math.abs(Mends[1 - i2]);
          // ratio in ACI 318-19 sign convention: + double curvature, − single curvature
          // (local end moments of same sign = double curvature)
          const ratio = M2 > 1 ? (M1 / M2) * (Mends[0] * Mends[1] > 0 ? 1 : -1) : 0;
          const M2first = Math.abs(Mfirst[i2]);
          const lu = (F.H[st] - F.H[st - 1]) - (FR.braced(st) ? F.fr.beams[st - 1].h : 0);   // storey clear height
          const ln = sg.lines[dl];
          const kns = o.kns === 'chart' && !sg.cant ? ln.kns : 1.0;
          const Pc = PI ** 2 * EIns / (kns * lu) ** 2;
          let Cm = (transverse || M2min > M2 || M2 === 0) ? 1.0 : 0.6 - 0.4 * ratio;
          if (code.cmMin) Cm = Math.max(Cm, code.cmMin);
          let dns = Pu < 0.75 * Pc ? Math.max(1, Cm / (1 - Pu / (0.75 * Pc))) : Infinity;
          let Mc;
          if (sg.cant) {                                     // cantilever segment (no beam at top): as book v2
            dns = 1.0;                                       // max moment at fixed base; δs governs
            Mc = Math.max(M2, stab.ds * M2min);
          } else Mc = dns * Math.max(M2, M2min);
          if (!isFinite(ds) || !isFinite(dns) || isNaN(Mc)) { Mc = Infinity; R.warnings.push(`ไม่เสถียร (ΣPu ≥ 0.75ΣPc หรือ Pu ≥ 0.75Pc) ทิศ ${dir} ชั้น ${st} ใน ${cb.id} → ขยายหน้าตัด`); }
          const amp = Mc / Math.max(M2first, M2min);
          row.dir[dir] = { k, h, Ig, Ise, Mns, Ms, ds, dsM: stab.dsM, sway: stab.sway, cant: sg.cant, Mends, Mfirst, M1, M2, ratio,
            M2first, M2min, lu, luS: sg.lu, lcS: sg.lc, kns, ks: ln.ks, EIns, Pc, Cm, transverse, dns, Mc,
            klrS: ln.ks * sg.lu / r[dir], klrN: kns * lu / r[dir], limN: M2 > 0 ? Math.min(34 + 12 * ratio, 40) : 34,
            amp, psiA: ln.psiA, psiB: ln.psiB, r: r[dir] };
        });
        // ---- section checks
        const cx = curves.X, cy = curves.Y;
        const capX = capAt(cx, Pu), capY = capAt(cy, Pu);
        const McX = row.dir.X.Mc, McY = row.dir.Y.Mc;
        row.capX = capX; row.capY = capY;
        row.rX = capX ? McX / capX.phiM : Infinity; row.rY = capY ? McY / capY.phiM : Infinity;
        const a = o.alpha;
        row.lc = (capX && capY) ? (McX / capX.phiM) ** a + (McY / capY.phiM) ** a : Infinity;
        const phiPo = code.phi.c * sec.Po;                   // Bresler reciprocal (valid Pu ≥ 0.1 f'c Ag)
        const PnX = capAtEcc(cx, Pu > 0 ? McX / Pu : 1e9), PnY = capAtEcc(cy, Pu > 0 ? McY / Pu : 1e9);
        const Pni = (PnX > 0 && PnY > 0) ? 1 / (1 / PnX + 1 / PnY - 1 / phiPo) : 0;
        row.bres = { PnX, PnY, phiPo, Pni, ratio: Pni > 0 ? Pu / Pni : Infinity, valid: Pu >= 0.1 * mat.fc * sec.Ag };
        row.ratio = o.biax === 'bresler' ? Math.max(row.bres.ratio, row.rX, row.rY) : Math.max(row.lc, row.rX, row.rY);
        row.over = Pu > cx.phiPmax;
        C.rows.push(row);
      }
      R.combos.push(C);
    });
    // exact contour (expensive) — only when selected and not in fast (auto-design screening) mode
    const exact = o.biax === 'exact' && !opts.fast;
    R.combos.forEach(C => C.rows.forEach(row => {
      if (exact) { row.cont = contourAt(code, sec, row.Pu, 31); row.ex = contourRatio(row.cont, row.dir.X.Mc, row.dir.Y.Mc); row.ratio = row.ex; }
      if (row.over || row.ratio == null || isNaN(row.ratio)) row.ratio = Infinity;
    }));
    let gov = null;
    R.combos.forEach((C, ci) => C.rows.forEach((row, si) => { if (!gov || row.ratio > gov.ratio) gov = { ci, si, ratio: row.ratio }; }));
    R.gov = gov;
    if (gov && !opts.fast) { const row = R.combos[gov.ci].rows[gov.si]; if (!row.cont) { row.cont = contourAt(code, sec, row.Pu, 31); row.ex = contourRatio(row.cont, row.dir.X.Mc, row.dir.Y.Mc); } }
    R.amp = Math.max(...R.combos.flatMap(C => C.rows.flatMap(rw => [rw.dir.X.amp, rw.dir.Y.amp])).filter(x => !isNaN(x)));
    if (R.amp > 1.4 + 1e-9) R.warnings.push(`Mc/M1st = ${R.amp.toFixed(2)} > 1.4 — ผลลำดับที่สองเกิน (ACI ${P.cl.amp}) → ขยายหน้าตัด/เพิ่มการยึดรั้ง`);
    R.rho = sec.Ast / sec.Ag;
    R.tieMax = Math.min(16 * sec.dbMin, 48 * sec.dt, Math.min(sec.cx, sec.cy));
    R.detail = detailing(sec, o.smax || 30);
    R.detail.forEach(w => R.warnings.push(w + ` (ACI ${P.cl.rho} / 25.2.3)`));
    R.warnings = [...new Set(R.warnings)].slice(0, 8);
    R.ok = gov && gov.ratio <= 1 && R.amp <= 1.4 + 1e-9 && !R.detail.length;
    R.cost = costPerM(sec, model.price);
    return R;
  }

  /* cost per metre of column (concrete + steel + formwork), baht */
  function costPerM(sec, pr = {}) {
    const conc = pr.conc ?? 2800, steel = pr.steel ?? 28, form = pr.form ?? 350;
    const c = sec.Ag / 1e4 * conc, s = sec.Ast / 1e4 * 7850 * steel, f = 2 * (sec.cx + sec.cy) / 100 * form;
    return { conc: c, steel: s, form: f, total: c + s + f, steelKg: sec.Ast / 1e4 * 7850 };
  }

  function run(model) {
    const P = prep(model);
    const cols = model.columns.map(c => designColumn(P, c));
    return { P, cols, code: P.code, ver: P.ver, cl: P.cl };
  }

  /* ------------------------------------------------------------------
   * 10. AUTO-DESIGN
   *   mode 'rebar' : lock section → most economical reinforcement
   *   mode 'size'  : lock reinforcement (sizes + counts) → smallest/cheapest cx × cy
   *   mode 'both'  : search section + reinforcement, cheapest cost per metre
   *   returns up to opts.nOpt passing alternatives, sorted by cost
   *   opts = { mode, sizes:[cm], mixed, nmin, nmax, cxMin, cxMax, cyMin, cyMax, step, nOpt }
   * ------------------------------------------------------------------ */
  function rebarCandidates(col, opts, mat, smax) {
    // locks: opts.lockDb → keep the column's bar sizes; opts.lockN → keep its bar counts
    const rb0 = col.rebar.type === 'perim' ? col.rebar : { nX: 3, nY: 3, dbc: 2.0, dbx: 2.0, dby: 2.0 };
    const S = opts.sizes.slice().sort((a, b) => a - b), out = [];
    const SC = opts.lockDb ? [rb0.dbc] : S, SX = opts.lockDb ? [rb0.dbx] : S, SY = opts.lockDb ? [rb0.dby] : S;
    const NX = opts.lockN ? [rb0.nX] : [], NY = opts.lockN ? [rb0.nY] : [];
    if (!opts.lockN) for (let n = opts.nmin || 2; n <= opts.nmax; n++) { NX.push(n); NY.push(n); }
    SC.forEach(dbc => SX.forEach(dbx => SY.forEach(dby => {
      if (!opts.lockDb && !opts.mixed && (dbx !== dbc || dby !== dbc)) return;
      if (!opts.lockDb && (dbx > dbc || dby > dbc)) return; // corner bar = largest (practice)
      for (const nX of NX) for (const nY of NY) {
        if (!opts.lockDb && nX === 2 && dbx !== dbc) continue;   // no intermediate bars → dbx irrelevant
        if (!opts.lockDb && nY === 2 && dby !== dbc) continue;
        const rebar = { type: 'perim', nX, nY, dbc, dbx, dby };
        const sec = makeSection(Object.assign({}, col, { rebar }), mat);
        if (detailing(sec, smax).length) continue;
        out.push({ rebar, sec, cost: costPerM(sec, opts.price).total });
      }
    })));
    out.sort((a, b) => a.cost - b.cost || a.sec.nbar - b.sec.nbar);
    return out;
  }
  function pickOptions(list, n) {
    // list: passing {cx,cy,rebar,R,cost} sorted by cost → distinct alternatives incl. best uniform & fewest bars
    const seen = new Set(), res = [];
    const key = o => `${o.cx}x${o.cy}|${o.R.sec.label}|${o.rebar.nX},${o.rebar.nY}`;
    const add = (o, tag) => { if (!o) return; const k = key(o); if (seen.has(k)) { const e = res.find(r => key(r) === k); if (tag && !e.tags.includes(tag)) e.tags.push(tag); return; } seen.add(k); o.tags = tag ? [tag] : []; res.push(o); };
    add(list[0], 'ประหยัดสุด');
    add(list.find(o => o.R.sec.dbMax === o.R.sec.dbMin), 'เหล็กขนาดเดียว');
    add(list.slice().sort((a, b) => a.R.sec.nbar - b.R.sec.nbar || a.cost - b.cost)[0], 'จำนวนเส้นน้อยสุด');
    add(list.slice().sort((a, b) => a.R.sec.Ast - b.R.sec.Ast || a.cost - b.cost)[0], 'Ast น้อยสุด');
    for (const o of list) { if (res.length >= n) break; add(o); }
    return res.sort((a, b) => a.cost - b.cost);
  }
  function autoDesign(model, idx, opts) {
    const t0 = Date.now(), col0 = model.columns[idx], smax = model.opt.smax || 30, nOpt = opts.nOpt || 8;
    opts.price = model.price;
    const fastPass = (P, col) => { const R = designColumn(P, col, { fast: true }); return R.ok ? R : null; };
    const withCol = c => Object.assign({}, model, { columns: model.columns.map((x, k) => k === idx ? c : x) });
    const found = []; let tried = 0, note = '';
    const searchRebar = (P, col, limit) => {                // passing rebar options for a fixed section
      const cand = rebarCandidates(col, opts, model.mat, smax), pass = [];
      if (!cand.length) return pass;
      const strongest = cand.reduce((a, b) => b.sec.Ast > a.sec.Ast ? b : a);
      tried++; if (!fastPass(P, Object.assign({}, col, { rebar: strongest.rebar }))) return pass;
      for (const c of cand) {
        if (pass.length >= limit || tried > 4000) break;
        tried++;
        const R = fastPass(P, Object.assign({}, col, { rebar: c.rebar }));
        if (R) pass.push({ cx: col.cx, cy: col.cy, rebar: c.rebar, R, cost: c.cost });
      }
      return pass;
    };
    const sizes = () => {
      const L = [];
      for (let cx = opts.cxMin; cx <= opts.cxMax + 1e-9; cx += opts.step) for (let cy = opts.cyMin; cy <= opts.cyMax + 1e-9; cy += opts.step) {
        const sec = { Ag: cx * cy, Ast: 0, cx, cy }; L.push({ cx, cy, lb: costPerM(sec, model.price).total });
      }
      return L.sort((a, b) => a.lb - b.lb);
    };
    if (opts.mode === 'rebar') {
      const P = prep(model);
      found.push(...searchRebar(P, col0, 40));
      if (!found.length) note = 'หน้าตัดนี้ไม่มีชุดเหล็กใดผ่าน (หรือเสาไม่เสถียร) → ใช้โหมดหาขนาดเสา';
    } else if (opts.mode === 'size') {
      for (const s of sizes()) {
        if (found.length >= nOpt || Date.now() - t0 > 20000) break;
        const col = Object.assign({}, col0, { cx: s.cx, cy: s.cy });
        if (detailing(makeSection(col, model.mat), smax).length) continue;
        tried++;
        const P = prep(withCol(col)), R = fastPass(P, col);
        if (R) found.push({ cx: s.cx, cy: s.cy, rebar: col0.rebar, R, cost: R.cost.total });
      }
      if (!found.length) note = 'ไม่มีขนาดเสาในช่วงที่กำหนดที่ผ่านด้วยเหล็กชุดนี้ → ขยายช่วงขนาด หรือเพิ่มเหล็ก';
    } else {
      let best = [];
      for (const s of sizes()) {
        if (Date.now() - t0 > 25000) { note = 'หยุดค้นหาที่ 25 วินาที (ผลอาจยังไม่ครบ)'; break; }
        if (best.length >= nOpt && s.lb > best[nOpt - 1].cost) break;   // lower bound already worse
        const col = Object.assign({}, col0, { cx: s.cx, cy: s.cy });
        const P = prep(withCol(col));
        const pass = searchRebar(P, col, 3);
        best = best.concat(pass).sort((a, b) => a.cost - b.cost);
      }
      found.push(...best);
      if (!found.length) note = 'ไม่พบหน้าตัด+เหล็กที่ผ่านในช่วงที่กำหนด';
    }
    found.sort((a, b) => a.cost - b.cost);
    const options = pickOptions(found, nOpt);
    // final verification of each option with the full method (exact contour if selected)
    options.forEach(op => {
      const col = Object.assign({}, col0, { cx: op.cx, cy: op.cy, rebar: op.rebar });
      const R = designColumn(prep(withCol(col)), col);
      op.R = R; op.ratio = R.gov.ratio; op.ok = R.ok;
    });
    return { options, tried, ms: Date.now() - t0, note };
  }

  /* re-check one column with edited size / reinforcement (re-analyses frames because size changes stiffness) */
  function checkColumn(model, idx, col) {
    const m = Object.assign({}, model, { columns: model.columns.map((x, k) => k === idx ? col : x) });
    return designColumn(prep(m), col);
  }

  const VERSION = '1.3';
  const api = { VERSION, CODES, CL, run, prep, designColumn, autoDesign, checkColumn, makeSection, detailing, costPerM, curve, capAt, contourAt, contourRatio, kSway, kNonsway, Ec, beta1, expandCombos, nominal, phiOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RCC = api;
})(typeof window !== 'undefined' ? window : globalThis);
