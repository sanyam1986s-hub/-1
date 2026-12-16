// StructDetailing Web v1.23.1 (UI = SDB window of the AutoCAD plugin, from Core SdbLayout) — first written v1.8.0. Engine = the same C# Core (WebAssembly), called through api(method, args).
// Without the WebAssembly build (local test server) the same calls go to POST /api/<method>.
{
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const status = t => { $('#status').textContent = t; };

// ------------------------------------------------------------------ engine bridge
let backend = null;
async function initBackend() {
  try {
    let m; try { m = await import('./framework/dotnet.js'); } catch (e1) { m = await import('./_framework/dotnet.js'); }   // 'framework' = published copy (claude.ai reserves names starting with _)
    const rt = await m.dotnet.create();
    const ex = await rt.getAssemblyExports(rt.getConfig().mainAssemblyName);
    rt.runMain().catch(() => {});
    const call = ex.StructDetailing.Web.Interop.Call;
    backend = async (meth, args) => call(meth, JSON.stringify(args));
  } catch (e) {
    backend = async (meth, args) => (await fetch('api/' + meth, { method: 'POST', body: JSON.stringify(args) })).text();
  }
}
async function api(meth, args = {}) {
  const j = JSON.parse(await backend(meth, args));
  if (j.error) throw new Error(j.error);
  return j.ok;
}

// ------------------------------------------------------------------ state
let S = null, P = null, plan = 0, mode = 'Footing', selectMode = false, free = false;
let sel = [], hover = null, tool = null, pick1 = null;
const undo = [];
const MODES = [['Footing', 'ฐานรากแผ่', 'Footings'], ['PileCap', 'ฐานรากเข็ม', 'PileCaps'], ['Column', 'เสา', 'Columns'],
               ['Beam', 'คาน', 'Beams'], ['Slab', 'พื้น', 'Slabs'], ['Truss', 'โครงถัก', 'Trusses']];
const kindOfMode = m => MODES.find(x => x[0] === m)[2];
const Cur = () => P.Plans[plan];
function snapshot() { undo.push(JSON.stringify(P)); if (undo.length > 60) undo.shift(); }
function persist() { try { localStorage.setItem('sdweb.project', JSON.stringify(P)); } catch (e) {} sdbRefreshSoon(); }
function edited(redraw = true) { persist(); if (redraw) drawPlan(); }

// ------------------------------------------------------------------ plan geometry (same rules as PlanLayout in Core)
const cum = a => a.reduce((r, v) => (r.push(r[r.length - 1] + v), r), [0]);
const GX = pl => cum(pl.SpacingX), GY = pl => cum(pl.SpacingY);
const isFree = o => o.X != null || o.X1 != null;
function nodePos(pl, n) { if (n.X != null && n.Y != null) return [n.X, n.Y]; const gx = GX(pl), gy = GY(pl); return n.I < gx.length && n.J < gy.length ? [gx[n.I], gy[n.J]] : null; }
function beamEnds(pl, b) {
  if (b.X1 != null) return [[b.X1, b.Y1], [b.X2, b.Y2]];
  const gx = GX(pl), gy = GY(pl);
  return b.I1 < gx.length && b.I2 < gx.length && b.J1 < gy.length && b.J2 < gy.length ? [[gx[b.I1], gy[b.J1]], [gx[b.I2], gy[b.J2]]] : null;
}
function slabBox(pl, q) {
  if (q.X1 != null) return [Math.min(q.X1, q.X2), Math.min(q.Y1, q.Y2), Math.max(q.X1, q.X2), Math.max(q.Y1, q.Y2)];
  const gx = GX(pl), gy = GY(pl);
  return q.I + 1 < gx.length && q.J + 1 < gy.length ? [gx[q.I], gy[q.J], gx[q.I + 1], gy[q.J + 1]] : null;
}
const isTruss = mark => P.Trusses.some(t => t.Mark === mark);
function kindOf(o) {
  if (o.Kind) return o.Kind;                     // node: Footing / PileCap / Column
  if (o.I1 !== undefined) return isTruss(o.Mark) ? 'Truss' : 'Beam';
  return 'Slab';
}
const listOf = o => o.Kind ? Cur().Nodes : o.I1 !== undefined ? Cur().Beams : Cur().Slabs;
const allItems = () => [...Cur().Nodes, ...Cur().Beams, ...Cur().Slabs].filter(valid);
function valid(o) { const pl = Cur(); return o.Kind ? !!nodePos(pl, o) : o.I1 !== undefined ? !!beamEnds(pl, o) : !!slabBox(pl, o); }
const sameFdn = (a, b) => ['Footing', 'PileCap'].includes(a) && ['Footing', 'PileCap'].includes(b);
const kindAllowed = o => !$('#onlyKind').checked || kindOf(o) === mode || sameFdn(kindOf(o), mode);
function nodeSize(n) {
  if (n.Kind === 'Footing') { const f = P.Footings.find(x => x.Mark === n.Mark); return f ? [f.B, f.L] : [1200, 1200]; }
  if (n.Kind === 'Column') { const c = P.Columns.find(x => x.Mark === n.Mark); return c && c.B > 0 ? [c.B, Math.max(c.Hd, 1)] : [400, 400]; }
  return [1500, 1500];
}
const segDist = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy; const t = L2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };

// ------------------------------------------------------------------ plan view (SVG from the engine + overlay)
let svg = null, vb = null, vb0 = null, wpp = 10;   // world units per screen pixel
async function drawPlan(fit = false) {
  const wrap = $('#canvasWrap');
  if (!P.Plans.length) { wrap.querySelector('svg')?.remove(); $('#hint').textContent = 'ยังไม่มีผัง — กด + ผังใหม่'; return; }
  const r = await api('plan', { project: P, plan });
  const keep = vb && !fit ? vb.slice() : null;
  wrap.querySelector('svg')?.remove();
  wrap.insertAdjacentHTML('beforeend', r.svg);
  svg = wrap.querySelector('svg'); svg.removeAttribute('width'); svg.removeAttribute('height'); svg.style.background = 'transparent';
  const base = svg.querySelector('g'); base.id = 'base';
  svg.insertAdjacentHTML('beforeend', '<g id="ov"></g>');
  vb0 = svg.getAttribute('viewBox').split(' ').map(Number);
  vb = keep || vb0.slice(); setVb();
  hint();
  drawOverlay();
}
function setVb() { if (!svg) return; svg.setAttribute('viewBox', vb.join(' ')); const r = svg.getBoundingClientRect(); wpp = Math.max(vb[2] / Math.max(r.width, 1), vb[3] / Math.max(r.height, 1)); }
function toWorld(ev) { const r = svg.getBoundingClientRect(); const s = Math.max(vb[2] / r.width, vb[3] / r.height); const ox = vb[0] + (vb[2] - r.width * s) / 2, oy = vb[1] + (vb[3] - r.height * s) / 2; const x = ox + (ev.clientX - r.left) * s, y = oy + (ev.clientY - r.top) * s; return [x, -y]; }
function hint() { $('#hint').textContent = (selectMode ? 'โหมดเลือก/แก้ไข' : 'โหมดวาง: ' + MODES.find(m => m[0] === mode)[1]) + (free ? ' • อิสระ (นอก Grid)' : ' • ตาม Grid') + (tool ? ' • คำสั่ง: ' + tool : ''); }

function shape(o, cls) {
  const pl = Cur();
  if (o.Kind) {
    const p = nodePos(pl, o); if (!p) return ''; let [w, h] = nodeSize(o); const m = o.Kind === 'Column' ? 60 : 0;
    w = w / 2 + m; h = h / 2 + m;
    return `<rect class="${cls}" x="${p[0] - w}" y="${-p[1] - h}" width="${2 * w}" height="${2 * h}"/>`;
  }
  if (o.I1 !== undefined) {
    const e = beamEnds(pl, o); if (!e) return '';
    const bt = P.Beams.find(x => x.Mark === o.Mark); const bw = isTruss(o.Mark) ? 0 : (bt?.B ?? 250);
    const pts = `${e[0][0]},${-e[0][1]} ${e[1][0]},${-e[1][1]}`;
    return (bw > 0 ? `<polyline points="${pts}" class="${cls}" style="stroke-width:${bw}px;vector-effect:none;opacity:.45"/>` : '') + `<polyline points="${pts}" class="${cls}"/>`;
  }
  const b = slabBox(pl, o); if (!b) return ''; const r = Math.min(b[2] - b[0], b[3] - b[1]) * 0.06;
  return `<rect class="${cls}" x="${b[0] + r}" y="${-b[3] + r}" width="${b[2] - b[0] - 2 * r}" height="${b[3] - b[1] - 2 * r}"/>`;
}
let bandRect = null, rubber = null;
function drawOverlay() {
  if (!svg) return;
  let h = sel.map(o => shape(o, 'sel')).join('');
  if (hover && !sel.includes(hover)) h += shape(hover, 'hov');
  if (Array.isArray(hover)) h = sel.map(o => shape(o, 'sel')).join('') + hover.map(o => shape(o, 'hov')).join('');
  if (bandRect) { const [x1, y1, x2, y2, c] = bandRect; h += `<rect class="band${c ? ' cross' : ''}" x="${Math.min(x1, x2)}" y="${-Math.max(y1, y2)}" width="${Math.abs(x2 - x1)}" height="${Math.abs(y2 - y1)}"/>`; }
  if (rubber) { const [a, b] = rubber; h += mode === 'Slab' && !tool ? `<rect class="rub" x="${Math.min(a[0], b[0])}" y="${-Math.max(a[1], b[1])}" width="${Math.abs(b[0] - a[0])}" height="${Math.abs(b[1] - a[1])}"/>` : `<line class="rub" x1="${a[0]}" y1="${-a[1]}" x2="${b[0]}" y2="${-b[1]}"/>`; }
  svg.querySelector('#ov').innerHTML = h;
  $('#canvasWrap').classList.toggle('dim', sel.length > 0);
}

// ------------------------------------------------------------------ hit testing / snapping
function hitAny(x, y) {
  const pl = Cur(); const tol = Math.max(10 * wpp, 150); let best = null, bd = Infinity;
  for (const o of allItems().filter(kindAllowed)) {
    let d;
    if (o.Kind) {
      const c = nodePos(pl, o), [w, h] = nodeSize(o);
      const dx = Math.max(0, Math.abs(x - c[0]) - w / 2), dy = Math.max(0, Math.abs(y - c[1]) - h / 2); d = Math.hypot(dx, dy);
      if (d > tol) continue; d -= o.Kind === 'Column' ? 2 * tol : tol; if (kindOf(o) === mode) d -= tol;
    } else if (o.I1 !== undefined) {
      const e = beamEnds(pl, o); d = segDist([x, y], e[0], e[1]); if (d > tol) continue; if (kindOf(o) === mode) d -= tol * 0.5;
    } else {
      const b = slabBox(pl, o); if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue; d = mode === 'Slab' ? -10 * tol : tol * 0.9;
    }
    if (d < bd) { bd = d; best = o; }
  }
  return best;
}
const step = () => { const v = parseFloat($('#snap').value); return v > 0 ? v : 50; };
function snapPt(x, y) {
  const pl = Cur(), tol = Math.max(10 * wpp, 50); let best = null, bd = tol;
  const test = (px, py) => { const d = Math.hypot(px - x, py - y); if (d < bd) { bd = d; best = [px, py]; } };
  for (const a of GX(pl)) for (const b of GY(pl)) test(a, b);
  for (const n of pl.Nodes) { const p = nodePos(pl, n); if (p) test(p[0], p[1]); }
  for (const b of pl.Beams) { const e = beamEnds(pl, b); if (e) { test(...e[0]); test(...e[1]); } }
  if (best) return best; const s = step(); return [Math.round(x / s) * s, Math.round(y / s) * s];
}
function nearestNode(x, y) { const gx = GX(Cur()), gy = GY(Cur()); let bi = 0, bj = 0, bd = Infinity; gx.forEach((a, i) => gy.forEach((b, j) => { const d = Math.hypot(a - x, b - y); if (d < bd) { bd = d; bi = i; bj = j; } })); return [bi, bj]; }
function nearestSeg(x, y) {
  const gx = GX(Cur()), gy = GY(Cur()); let best = null, bd = Infinity;
  for (let j = 0; j < gy.length; j++) for (let i = 0; i + 1 < gx.length; i++) { const d = segDist([x, y], [gx[i], gy[j]], [gx[i + 1], gy[j]]); if (d < bd) { bd = d; best = [i, j, i + 1, j]; } }
  for (let i = 0; i < gx.length; i++) for (let j = 0; j + 1 < gy.length; j++) { const d = segDist([x, y], [gx[i], gy[j]], [gx[i], gy[j + 1]]); if (d < bd) { bd = d; best = [i, j, i, j + 1]; } }
  return best;
}
function nearestLine(x, y) { const gx = GX(Cur()), gy = GY(Cur()); let v = { d: Infinity }; gx.forEach((a, i) => { const d = Math.abs(a - x); if (d < v.d) v = { d, vertical: true, idx: i }; }); gy.forEach((b, j) => { const d = Math.abs(b - y); if (d < v.d) v = { d, vertical: false, idx: j }; }); return v; }
function cell(x, y) { const gx = GX(Cur()), gy = GY(Cur()); for (let i = 0; i + 1 < gx.length; i++) for (let j = 0; j + 1 < gy.length; j++) if (x >= gx[i] && x <= gx[i + 1] && y >= gy[j] && y <= gy[j + 1]) return [i, j]; return null; }
async function snapToGrid() { const r = await api('spacing', { project: P, plan }); P = r.project; }

// ------------------------------------------------------------------ placing (grid or free)
async function place(x, y, remove) {
  const pl = Cur(), mark = $('#markBox').value;
  if (!remove && !mark) { status('ยังไม่มี Type ในหมวดนี้ — สร้างที่แผงขวาก่อน'); return; }
  if (remove) {
    const h = hitAny(x, y);
    if (h && (kindOf(h) === mode || sameFdn(kindOf(h), mode)) && (isFree(h) || free)) { snapshot(); removeItem(h); edited(); return; }
    if (free) return;
  }
  snapshot();
  if (free && !remove) {
    const p = snapPt(x, y);
    if (['Footing', 'PileCap', 'Column'].includes(mode)) {
      const fdn = mode !== 'Column';
      pl.Nodes = pl.Nodes.filter(q => !((fdn ? q.Kind !== 'Column' : q.Kind === 'Column') && (pos => pos && Math.abs(pos[0] - p[0]) < 1 && Math.abs(pos[1] - p[1]) < 1)(nodePos(pl, q))));
      pl.Nodes.push({ Kind: mode, Mark: mark, I: 0, J: 0, X: p[0], Y: p[1], Group: '' });
      await snapToGrid(); edited(); status(`วาง ${mark} ที่ X=${p[0].toFixed(0)}, Y=${p[1].toFixed(0)}`); return;
    }
    if (!pick1) { pick1 = p; undo.pop(); status(mode === 'Slab' ? 'คลิกมุมตรงข้ามของแผ่นพื้น (Esc = ยกเลิก)' : 'คลิกจุดปลาย (Esc = ยกเลิก)'); return; }
    const a = pick1; pick1 = null; rubber = null;
    if (Math.hypot(p[0] - a[0], p[1] - a[1]) < 1) return;
    if (mode === 'Slab') { if (Math.abs(p[0] - a[0]) < 1 || Math.abs(p[1] - a[1]) < 1) return; pl.Slabs.push({ Mark: mark, I: 0, J: 0, X1: Math.min(a[0], p[0]), Y1: Math.min(a[1], p[1]), X2: Math.max(a[0], p[0]), Y2: Math.max(a[1], p[1]), Group: '' }); }
    else pl.Beams.push({ Mark: mark, I1: 0, J1: 0, I2: 0, J2: 0, X1: a[0], Y1: a[1], X2: p[0], Y2: p[1], Group: '' });
    await snapToGrid(); edited(); status(`วาง ${mark} แล้ว — คลิกจุดเริ่มชิ้นต่อไป`); return;
  }
  if (['Footing', 'PileCap', 'Column'].includes(mode)) {
    const [i, j] = nearestNode(x, y), fdn = mode !== 'Column';
    pl.Nodes = pl.Nodes.filter(q => isFree(q) || !(q.I === i && q.J === j && (fdn ? q.Kind !== 'Column' : q.Kind === 'Column')));
    if (!remove) pl.Nodes.push({ Kind: mode, Mark: mark, I: i, J: j, X: null, Y: null, Group: '' });
  } else if (mode === 'Beam') {
    const s = nearestSeg(x, y); if (!s) return;
    pl.Beams = pl.Beams.filter(b => isFree(b) || isTruss(b.Mark) || !((b.I1 === s[0] && b.J1 === s[1] && b.I2 === s[2] && b.J2 === s[3]) || (b.I1 === s[2] && b.J1 === s[3] && b.I2 === s[0] && b.J2 === s[1])));
    if (!remove) pl.Beams.push({ Mark: mark, I1: s[0], J1: s[1], I2: s[2], J2: s[3], X1: null, Y1: null, X2: null, Y2: null, Group: '' });
  } else if (mode === 'Truss') {
    const g = nearestLine(x, y), nx = pl.SpacingX.length, ny = pl.SpacingY.length;
    const it = g.vertical ? { I1: g.idx, J1: 0, I2: g.idx, J2: ny } : { I1: 0, J1: g.idx, I2: nx, J2: g.idx };
    pl.Beams = pl.Beams.filter(b => isFree(b) || !(isTruss(b.Mark) && b.I1 === it.I1 && b.J1 === it.J1 && b.I2 === it.I2 && b.J2 === it.J2));
    if (!remove) pl.Beams.push({ Mark: mark, ...it, X1: null, Y1: null, X2: null, Y2: null, Group: '' });
  } else {
    const c = cell(x, y); if (!c) return;
    pl.Slabs = pl.Slabs.filter(q => isFree(q) || !(q.I === c[0] && q.J === c[1]));
    if (!remove) pl.Slabs.push({ Mark: mark, I: c[0], J: c[1], X1: null, Y1: null, X2: null, Y2: null, Group: '' });
  }
  edited();
}
function removeItem(o) { const l = listOf(o); const i = l.indexOf(o); if (i >= 0) l.splice(i, 1); sel = sel.filter(x => x !== o); }

// ------------------------------------------------------------------ selection
function showSel(sync = true) {
  sel = sel.filter(o => listOf(o).includes(o) && valid(o));
  const marks = [...new Set(sel.map(o => o.Mark))], groups = [...new Set(sel.map(o => o.Group).filter(Boolean))];
  $('#selInfo').textContent = sel.length ? `เลือก ${sel.length} รายการ • Type: ${marks.join(', ')}` + (groups.length ? ` • กลุ่ม: ${groups.join(', ')}` : '') : 'ยังไม่ได้เลือก';
  if (groups.length === 1) $('#group').value = groups[0];
  if (sync && sel.length) { const last = sel[sel.length - 1]; openSide(kindOfMode(kindOf(last)), last.Mark, false); }
  drawOverlay();
}
function boxSelect(x1, y1, x2, y2, crossing, add) {
  const pl = Cur(), ax = Math.min(x1, x2), bx = Math.max(x1, x2), ay = Math.min(y1, y2), by = Math.max(y1, y2);
  const In = p => p[0] >= ax && p[0] <= bx && p[1] >= ay && p[1] <= by;
  const segHit = (a, b) => { for (let i = 0; i <= 20; i++) { const t = i / 20; if (In([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])) return true; } return false; };
  const found = allItems().filter(kindAllowed).filter(o => {
    if (o.Kind) return In(nodePos(pl, o));
    if (o.I1 !== undefined) { const e = beamEnds(pl, o); return crossing ? segHit(e[0], e[1]) : In(e[0]) && In(e[1]); }
    const b = slabBox(pl, o); return crossing ? !(b[2] < ax || b[0] > bx || b[3] < ay || b[1] > by) : In([b[0], b[1]]) && In([b[2], b[3]]);
  });
  if (!add) sel = [];
  for (const o of found) if (!sel.includes(o)) sel.push(o);
  showSel();
}

// ------------------------------------------------------------------ copy / move / grid tools
function startTool(t) {
  if ((t === 'Copy' || t === 'Move') && !sel.length) { status('เลือกชิ้นส่วนก่อน (โหมด เลือก/แก้ไข) แล้วกด คัดลอก/ย้าย'); return; }
  tool = t; pick1 = null; hint();
  status({ Copy: 'คัดลอก: คลิกจุดฐาน แล้วคลิกจุดวาง (วางซ้ำได้, คลิกขวา/Esc = จบ)', Move: 'ย้าย: คลิกจุดฐาน แล้วคลิกจุดใหม่', GridX: 'คลิกตำแหน่ง X ของ Grid แนวตั้งเส้นใหม่', GridY: 'คลิกตำแหน่ง Y ของ Grid แนวนอนเส้นใหม่', GridDel: 'คลิกใกล้เส้น Grid ที่ต้องการลบ' }[t]);
}
function cancelTool() { tool = null; pick1 = null; rubber = null; bandRect = null; hint(); drawOverlay(); status('ยกเลิกคำสั่ง'); }
function offsetCopy(o, dx, dy) {
  const pl = Cur();
  if (o.Kind) { const p = nodePos(pl, o); return { ...o, X: p[0] + dx, Y: p[1] + dy }; }
  if (o.I1 !== undefined) { const e = beamEnds(pl, o); return { ...o, X1: e[0][0] + dx, Y1: e[0][1] + dy, X2: e[1][0] + dx, Y2: e[1][1] + dy }; }
  const b = slabBox(pl, o); return { ...o, X1: b[0] + dx, Y1: b[1] + dy, X2: b[2] + dx, Y2: b[3] + dy };
}
async function toolClick(x, y, btn) {
  if (btn === 2) { cancelTool(); return; }
  if (tool === 'Copy' || tool === 'Move') {
    const p = snapPt(x, y);
    if (!pick1) { pick1 = p; status('คลิกจุดวาง'); return; }
    const dx = p[0] - pick1[0], dy = p[1] - pick1[1]; if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    snapshot();
    const pl = Cur(), keys = [];
    for (const o of sel) {
      const n = offsetCopy(o, dx, dy), l = listOf(o);
      if (tool === 'Copy') l.push(n); else l[l.indexOf(o)] = n;
      keys.push([l === pl.Nodes ? 'Nodes' : l === pl.Beams ? 'Beams' : 'Slabs', l.indexOf(n)]);
    }
    await snapToGrid();
    sel = keys.map(([k, i]) => Cur()[k][i]).filter(Boolean);
    status(`${tool === 'Copy' ? 'คัดลอก' : 'ย้าย'} ${sel.length} ชิ้น ΔX=${dx.toFixed(0)} ΔY=${dy.toFixed(0)}` + (tool === 'Copy' ? ' — คลิกจุดวางต่อ หรือ Esc' : ''));
    if (tool === 'Move') { tool = null; pick1 = null; rubber = null; hint(); }
    edited(); return;
  }
  if (tool === 'GridX' || tool === 'GridY') {
    const ax = tool === 'GridX', v = Math.round((ax ? x : y) / step()) * step(); tool = null; hint(); snapshot();
    const r = await api('gridInsert', { project: P, plan, alongX: ax, v });
    if (!r.done) { undo.pop(); status('ใกล้ Grid เดิมเกินไป (< 100 mm)'); return; }
    P = r.project; sel = []; loadPlanFields(); edited(); drawPlan(true); status(`เพิ่ม Grid ${ax ? 'แนวตั้ง' : 'แนวนอน'} ที่ ${v} mm แล้ว`); return;
  }
  if (tool === 'GridDel') {
    const gx = GX(Cur()), gy = GY(Cur()), tol = Math.max(12 * wpp, 100); tool = null; hint();
    const ix = gx.findIndex(g => Math.abs(g - x) < tol), iy = gy.findIndex(g => Math.abs(g - y) < tol);
    if (ix < 0 && iy < 0) { status('ไม่พบเส้น Grid ใกล้จุดที่คลิก'); return; }
    const alongX = ix >= 0 && (iy < 0 || Math.abs(gx[ix] - x) <= Math.abs(gy[iy] - y));
    snapshot();
    const r = await api('gridDelete', { project: P, plan, alongX, i: alongX ? ix : iy });
    if (!r.done) { undo.pop(); status('ต้องเหลือ Grid อย่างน้อย 2 ช่วง'); return; }
    P = r.project; sel = []; loadPlanFields(); edited(); drawPlan(true); status('ลบ Grid แล้ว (ชิ้นส่วนคงตำแหน่งเดิม)');
  }
}

// ------------------------------------------------------------------ mouse on the plan
function bindCanvas() {
  const wrap = $('#canvasWrap'); let down = null, pan = null, lastClick = 0;
  wrap.addEventListener('contextmenu', e => e.preventDefault());
  wrap.addEventListener('wheel', e => {
    if (!svg) return; e.preventDefault();
    const [wx, wy] = toWorld(e), k = e.deltaY > 0 ? 1.15 : 1 / 1.15, sx = wx, sy = -wy;
    vb = [sx - (sx - vb[0]) * k, sy - (sy - vb[1]) * k, vb[2] * k, vb[3] * k]; setVb();
  }, { passive: false });
  wrap.addEventListener('pointerdown', e => {
    if (!svg) return;
    if (e.button === 1 || (e.button === 0 && e.shiftKey)) { pan = { x: e.clientX, y: e.clientY, v: vb.slice() }; wrap.setPointerCapture(e.pointerId); return; }
    down = { w: toWorld(e), x: e.clientX, y: e.clientY, btn: e.button, ctrl: e.ctrlKey || e.metaKey };
    wrap.setPointerCapture(e.pointerId);
  });
  wrap.addEventListener('pointermove', e => {
    if (!svg) return;
    if (pan) { const r = svg.getBoundingClientRect(), s = Math.max(vb[2] / r.width, vb[3] / r.height); vb[0] = pan.v[0] - (e.clientX - pan.x) * s; vb[1] = pan.v[1] - (e.clientY - pan.y) * s; setVb(); return; }
    const w = toWorld(e);
    if (down && selectMode && !tool && down.btn === 0 && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) { bandRect = [down.w[0], down.w[1], w[0], w[1], e.clientX < down.x]; drawOverlay(); return; }
    if (pick1) { rubber = [pick1, snapPt(w[0], w[1])]; drawOverlay(); status(`ΔX = ${(rubber[1][0] - pick1[0]).toFixed(0)}  ΔY = ${(rubber[1][1] - pick1[1]).toFixed(0)}`); return; }
    if (selectMode && !tool) { const h = hitAny(w[0], w[1]); if (h !== hover) { hover = h; drawOverlay(); } $('#status').textContent = h ? `${h.Mark} (${kindOf(h)}) — ดับเบิลคลิกแก้หน้าตัด` : `X=${w[0].toFixed(0)}  Y=${w[1].toFixed(0)}`; }
    else $('#status').textContent = `X=${w[0].toFixed(0)}  Y=${w[1].toFixed(0)}`;
  });
  wrap.addEventListener('pointerleave', () => { if (hover) { hover = null; drawOverlay(); } });
  wrap.addEventListener('pointerup', async e => {
    if (pan) { pan = null; return; }
    if (!down) return;
    const d = down; down = null; const w = toWorld(e);
    if (bandRect) { const b = bandRect; bandRect = null; boxSelect(b[0], b[1], b[2], b[3], b[4], d.ctrl); return; }
    const now = Date.now(), dbl = now - lastClick < 350 && d.btn === 0; lastClick = now;
    if (dbl && !tool && !pick1) { const h = hitAny(w[0], w[1]); if (h) { sel = [h]; showSel(); editType(kindOfMode(kindOf(h)), h.Mark); } else { vb = vb0.slice(); setVb(); } return; }
    if (tool) { await toolClick(w[0], w[1], d.btn); return; }
    if (selectMode) {
      if (d.btn === 2) { sel = []; showSel(false); return; }
      const h = hitAny(w[0], w[1]);
      if (!d.ctrl) sel = [];
      if (h) { const i = sel.indexOf(h); if (i >= 0 && d.ctrl) sel.splice(i, 1); else if (i < 0) sel.push(h); }
      showSel(); return;
    }
    await place(w[0], w[1], d.btn === 2);
  });
  addEventListener('keydown', e => {
    if (e.target.matches('input,select,textarea')) return;
    if (e.key === 'Escape') { if (tool || pick1) cancelTool(); else { sel = []; showSel(false); } }
    if (e.key === 'Delete' && sel.length && $('#vPlan').classList.contains('on')) deleteSel();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); doUndo(); }
  });
}
function deleteSel() { if (!sel.length) { status('ยังไม่ได้เลือกชิ้นส่วน'); return; } snapshot(); const n = sel.length; for (const o of [...sel]) removeItem(o); sel = []; hover = null; showSel(false); edited(); status(`ลบ ${n} ชิ้นส่วนแล้ว`); }
function doUndo() { if (!undo.length) { status('ไม่มีขั้นตอนให้ย้อน'); return; } P = JSON.parse(undo.pop()); sel = []; refreshAll(); status('ย้อนกลับแล้ว'); }

// ------------------------------------------------------------------ left tool panel
function loadPlanList() {
  $('#planList').innerHTML = P.Plans.map((p, i) => `<div data-i="${i}" class="${i === plan ? 'on' : ''}">${esc(p.Name)}</div>`).join('') || '<div class="mut">ยังไม่มีผัง</div>';
}
function loadPlanFields() {
  const p = Cur(); if (!p) return;
  $('#pName').value = p.Name; $('#pKind').value = p.Kind; $('#pLevel').value = p.Level ?? '';
  $('#pSx').value = p.SpacingX.join(','); $('#pSy').value = p.SpacingY.join(',');
}
function parseSpacing(t) { const v = []; for (const s of t.split(/[,; ]+/).filter(Boolean)) { const m = s.split(/[xX*]/); if (m.length === 2 && +m[0] > 0 && +m[1] > 0) v.push(...Array(+m[0]).fill(+m[1])); else if (+s > 0) v.push(+s); else return null; } return v.length ? v : null; }
function marksForMode() { const l = P[kindOfMode(mode)] || []; return l.map(t => t.Mark); }
function loadMarks(keep) { const prev = keep ?? $('#markBox').value; const m = marksForMode(); $('#markBox').innerHTML = m.map(x => `<option>${esc(x)}</option>`).join(''); if (m.includes(prev)) $('#markBox').value = prev; }
function setMode(m, fromSide = false) {
  mode = m; $$('#modes button').forEach(b => b.classList.toggle('on', b.dataset.m === m)); loadMarks(); hint();
  if (!fromSide) openSide(kindOfMode(m), $('#markBox').value, false);
}
function bindTools() {
  $('#modes').innerHTML = MODES.map(m => `<button data-m="${m[0]}">${m[1]}</button>`).join('');
  $('#modes').onclick = e => { const b = e.target.closest('button'); if (b) setMode(b.dataset.m); };
  $('#planList').onclick = e => { const d = e.target.closest('[data-i]'); if (!d) return; plan = +d.dataset.i; sel = []; loadPlanList(); loadPlanFields(); drawPlan(true); };
  $('#pAdd').onclick = () => { snapshot(); const c = Cur(); P.Plans.push({ Name: 'NEW PLAN', Kind: 'Floor', Level: '', SpacingX: c ? [...c.SpacingX] : [4000, 4000, 4000], SpacingY: c ? [...c.SpacingY] : [5000, 5000], Nodes: [], Beams: [], Slabs: [] }); plan = P.Plans.length - 1; loadPlanList(); loadPlanFields(); edited(); drawPlan(true); };
  $('#pDup').onclick = () => { if (!Cur()) return; snapshot(); const c = JSON.parse(JSON.stringify(Cur())); c.Name += ' (COPY)'; P.Plans.push(c); plan = P.Plans.length - 1; loadPlanList(); loadPlanFields(); edited(); };
  $('#pDel').onclick = () => { if (!Cur()) return; snapshot(); P.Plans.splice(plan, 1); plan = Math.max(0, plan - 1); sel = []; loadPlanList(); loadPlanFields(); edited(); drawPlan(true); };
  $('#pName').oninput = () => { if (!Cur()) return; Cur().Name = $('#pName').value; loadPlanList(); edited(); };
  $('#pLevel').oninput = () => { if (!Cur()) return; Cur().Level = $('#pLevel').value; edited(); };
  $('#pKind').onchange = () => { if (!Cur()) return; Cur().Kind = $('#pKind').value; edited(); };
  for (const [id, key] of [['#pSx', 'SpacingX'], ['#pSy', 'SpacingY']]) $(id).oninput = () => {
    const v = parseSpacing($(id).value); $(id).classList.toggle('bad', !v); if (!v || !Cur()) return;
    const pl = Cur(); pl[key] = v; const nx = pl.SpacingX.length, ny = pl.SpacingY.length;
    pl.Nodes = pl.Nodes.filter(n => isFree(n) || (n.I <= nx && n.J <= ny)); pl.Beams = pl.Beams.filter(b => isFree(b) || (b.I1 <= nx && b.I2 <= nx && b.J1 <= ny && b.J2 <= ny)); pl.Slabs = pl.Slabs.filter(s => isFree(s) || (s.I < nx && s.J < ny));
    edited(); };
  const act = s => { selectMode = s; $('#aPlace').classList.toggle('on', !s); $('#aSelect').classList.toggle('on', s); if (!s) { sel = []; showSel(false); } pick1 = null; rubber = null; hint(); };
  $('#aPlace').onclick = () => act(false); $('#aSelect').onclick = () => act(true);
  const pos = f => { free = f; $('#posGrid').classList.toggle('on', !f); $('#posFree').classList.toggle('on', f); pick1 = null; rubber = null; drawOverlay(); hint(); };
  $('#posGrid').onclick = () => pos(false); $('#posFree').onclick = () => pos(true);
  $('#markBox').onchange = () => openSide(kindOfMode(mode), $('#markBox').value, false);
  $('#fillAll').onclick = () => {
    const mark = $('#markBox').value, pl = Cur(); if (!mark || !pl) return; snapshot();
    const gx = GX(pl), gy = GY(pl);
    if (['Footing', 'PileCap', 'Column'].includes(mode)) { const fdn = mode !== 'Column'; pl.Nodes = pl.Nodes.filter(q => isFree(q) || (fdn ? q.Kind === 'Column' : q.Kind !== 'Column')); gx.forEach((_, i) => gy.forEach((_, j) => pl.Nodes.push({ Kind: mode, Mark: mark, I: i, J: j, X: null, Y: null, Group: '' }))); }
    else if (mode === 'Beam') { pl.Beams = pl.Beams.filter(b => isFree(b) || isTruss(b.Mark)); for (let j = 0; j < gy.length; j++) for (let i = 0; i + 1 < gx.length; i++) pl.Beams.push({ Mark: mark, I1: i, J1: j, I2: i + 1, J2: j, X1: null, Y1: null, X2: null, Y2: null, Group: '' }); for (let i = 0; i < gx.length; i++) for (let j = 0; j + 1 < gy.length; j++) pl.Beams.push({ Mark: mark, I1: i, J1: j, I2: i, J2: j + 1, X1: null, Y1: null, X2: null, Y2: null, Group: '' }); }
    else if (mode === 'Slab') { pl.Slabs = pl.Slabs.filter(isFree); for (let i = 0; i + 1 < gx.length; i++) for (let j = 0; j + 1 < gy.length; j++) pl.Slabs.push({ Mark: mark, I: i, J: j, X1: null, Y1: null, X2: null, Y2: null, Group: '' }); }
    else { pl.Beams = pl.Beams.filter(b => !isTruss(b.Mark)); gx.forEach((_, i) => pl.Beams.push({ Mark: mark, I1: i, J1: 0, I2: i, J2: gy.length - 1, X1: null, Y1: null, X2: null, Y2: null, Group: '' })); }
    edited(); };
  $('#clearKind').onclick = () => { const pl = Cur(); if (!pl) return; snapshot(); if (['Footing', 'PileCap', 'Column'].includes(mode)) pl.Nodes = pl.Nodes.filter(q => !(q.Kind === mode)); else if (mode === 'Slab') pl.Slabs = []; else pl.Beams = pl.Beams.filter(b => mode === 'Truss' ? !isTruss(b.Mark) : isTruss(b.Mark)); sel = []; edited(); };
  const pick = f => { if (!Cur()) return; if (!selectMode) act(true); sel = allItems().filter(f); showSel(); };
  $('#sKind').onclick = () => pick(o => kindOf(o) === mode || sameFdn(kindOf(o), mode));
  $('#sMark').onclick = () => pick(o => o.Mark === $('#markBox').value && kindOf(o) === mode);
  $('#sAll').onclick = () => pick(kindAllowed);
  $('#sDel').onclick = deleteSel;
  $('#sChange').onclick = () => { const m = $('#markBox').value; if (!sel.length || !m) return; snapshot(); let n = 0; for (const o of sel) if (kindOf(o) === mode || sameFdn(kindOf(o), mode)) { o.Mark = m; if (o.Kind && mode !== 'Column') o.Kind = mode; n++; } edited(); status(`เปลี่ยน ${n} ตำแหน่งเป็น ${m}`); };
  $('#sEdit').onclick = () => { const o = sel[sel.length - 1]; if (o) editType(kindOfMode(kindOf(o)), o.Mark); else editType(kindOfMode(mode), $('#markBox').value); };
  $('#tCopy').onclick = () => startTool('Copy'); $('#tMove').onclick = () => startTool('Move');
  $('#gX').onclick = () => startTool('GridX'); $('#gY').onclick = () => startTool('GridY'); $('#gDel').onclick = () => startTool('GridDel');
  $('#gSet').onclick = () => { if (!sel.length) return; snapshot(); for (const o of sel) o.Group = $('#group').value.trim(); edited(); showSel(false); };
  $('#gSel').onclick = () => { const g = $('#group').value.trim(); if (!g) return; pick(o => o.Group === g); };
  // side splitter
  let drag = null; $('#splitter').onpointerdown = e => { drag = { x: e.clientX, w: $('#side').getBoundingClientRect().width }; e.target.setPointerCapture(e.pointerId); };
  $('#splitter').onpointermove = e => { if (!drag) return; const w = Math.max(280, Math.min(innerWidth - 500, drag.w - (e.clientX - drag.x))); document.documentElement.style.setProperty('--sideW', w + 'px'); };
  $('#splitter').onpointerup = () => { drag = null; setVb(); };
}

// ------------------------------------------------------------------ forms (from the engine's [Ui] schema)
let storyList = [];
function fieldInput(f, obj, onChange) {
  const v = obj[f.name], id = 'f' + Math.random().toString(36).slice(2);
  let h;
  if (f.kind === 'bool') h = `<input type="checkbox" id="${id}" ${v ? 'checked' : ''}>`;
  else if (f.kind === 'choice') h = `<select id="${id}">${f.choices.map(c => `<option ${c === v ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>`;
  else if (f.kind === 'bar') h = `<select id="${id}">${S.bars.map(c => `<option ${c === v ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>`;
  else if (f.kind === 'story') h = `<select id="${id}"><option></option>${storyList.map(c => `<option ${c === v ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>`;
  else {
    const list = f.kind === 'steel' ? 'dlSteel' : f.presets ? 'dl' + f.name : '';
    if (f.presets && !document.getElementById(list)) document.body.insertAdjacentHTML('beforeend', `<datalist id="${list}">${f.presets.map(p => `<option value="${esc(p)}">`).join('')}</datalist>`);
    h = `<input id="${id}" value="${esc(v)}" ${list ? `list="${list}"` : ''} ${f.kind === 'number' ? 'inputmode="decimal"' : ''}>`;
  }
  const row = document.createElement('div'); row.className = 'fr';
  row.innerHTML = `<label for="${id}">${esc(f.label)}${f.unit ? ` <small>${esc(f.unit)}</small>` : ''}</label>${h}`;
  const el = row.querySelector('#' + id);
  const apply = () => {
    let nv;
    if (f.kind === 'bool') nv = el.checked;
    else if (f.kind === 'number') { nv = parseFloat(el.value); const ok = Number.isFinite(nv); el.classList.toggle('bad', !ok); if (!ok) return; if (f.int) nv = Math.round(nv); }
    else nv = el.value;
    if (obj[f.name] === nv) return; obj[f.name] = nv; onChange(f.name);
  };
  el.addEventListener(f.kind === 'bool' || el.tagName === 'SELECT' ? 'change' : 'input', apply);
  return row;
}
function renderForm(box, obj, fields, onChange, groups = true) {
  box.innerHTML = ''; let g = null;
  for (const f of fields) {
    if (groups && f.group !== g) { g = f.group; const d = document.createElement('div'); d.className = 'fg'; d.textContent = g; box.append(d); }
    box.append(fieldInput(f, obj, onChange));
  }
}

// ------------------------------------------------------------------ member panels (side of the plan + connections tab)
const panels = {};
function memberPanel(host, kindKey) {
  const k = S.kinds.find(x => x.key === kindKey);
  host.innerHTML = `<div class="mp"><div class="mpTop"><div><div class="grid2" style="margin-bottom:4px"><button data-a="add">+ เพิ่ม</button><button data-a="dup">⧉</button></div><button data-a="del" style="width:100%;margin-bottom:4px">✕ ลบ Type</button><div class="mpList"></div></div><div class="mpForm"><div class="form"></div></div></div><div class="mpPrev"></div></div>`;
  const st = { k, idx: 0, host };
  const list = () => kindKey.startsWith('Arch.') ? ((P.Arch ??= {})[kindKey.slice(5)] ??= []) : P[kindKey];   // v1.21.0 SDARCH lists live in P.Arch
  const renderList = () => { host.querySelector('.mpList').innerHTML = list().map((t, i) => `<div data-i="${i}" class="${i === st.idx ? 'on' : ''}" title="${esc(t.Description)}">${esc(t.Mark)} <small>${esc(t.Description || '')}</small></div>`).join(''); };
  let tm = null;
  const preview = () => { clearTimeout(tm); tm = setTimeout(async () => { const r = await api('preview', { project: P, kind: kindKey, index: st.idx }).catch(e => ({ svg: `<p class="mut">${esc(e.message)}</p>` })); const pv = host.querySelector('.mpPrev'); if (!pv) return; pv.innerHTML = r.svg;   /* v1.22.0 แผงถูกเปลี่ยนก่อน preview กลับมา */ pv.querySelector('svg')?.removeAttribute('width'); pv.querySelector('svg')?.removeAttribute('height'); }, 250); };
  const renderSel = () => {
    renderList(); const t = list()[st.idx]; const fb = host.querySelector('.mpForm .form');
    if (!t) { fb.innerHTML = '<p class="mut">ยังไม่มี Type — กด + เพิ่ม</p>'; host.querySelector('.mpPrev').innerHTML = ''; return; }
    renderForm(fb, t, k.fields, name => { if (name === 'Mark' || name === 'Description') { renderList(); loadMarks(); } persist(); preview(); drawPlanSoon(); if (kindKey === 'ContinuousBeams') cbTable(fb, t, () => { persist(); preview(); }); });
    if (kindKey === 'ContinuousBeams') cbTable(fb, t, () => { persist(); preview(); });   // v1.14.8 RCDC bar table
    preview();
  };
  host.querySelector('.mpList').onclick = e => { const d = e.target.closest('[data-i]'); if (!d) return; st.idx = +d.dataset.i; renderSel(); onPanelMark(kindKey, list()[st.idx].Mark); };
  host.querySelector('.mpTop').onclick = async e => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return; snapshot();
    if (a === 'add') { list().push(await api('newType', { project: P, kind: kindKey })); st.idx = list().length - 1; }
    if (a === 'dup' && list()[st.idx]) { const c = JSON.parse(JSON.stringify(list()[st.idx])); const pre = c.Mark.replace(/\d+$/, ''); let n = 1; while (list().some(x => x.Mark === pre + n)) n++; c.Mark = pre + n; list().push(c); st.idx = list().length - 1; }
    if (a === 'del' && list()[st.idx]) { list().splice(st.idx, 1); st.idx = Math.max(0, st.idx - 1); }
    persist(); renderSel(); loadMarks(); drawPlanSoon();
  };
  st.select = mark => { const i = list().findIndex(t => t.Mark === mark); if (i >= 0 && i !== st.idx) { st.idx = i; renderSel(); } };
  st.refresh = () => { st.idx = Math.min(st.idx, Math.max(0, list().length - 1)); renderSel(); };
  panels[kindKey] = st; renderSel(); return st;
}
let sideKind = 'Footings';
function buildSide() {
  const tabs = L ? L.side : MODES.map(m => m[1]);   // v1.15.0 same strip as the plugin (SdbLayout.SideTabs)
  $('#sideTabs').innerHTML = tabs.map(t => { const m = MODES.find(x => x[1] === t); return m ? `<button data-k="${m[2]}">${t}</button>` : `<button data-x="${t}">${t}</button>`; }).join('');
  $('#sideTabs').onclick = e => { const b = e.target.closest('[data-k],[data-x]'); if (!b) return; if (b.dataset.k) openSide(b.dataset.k, null, true); else sideX(b.dataset.x); };
}
function openSide(kindKey, mark, fromUser) {
  sideKind = kindKey; parkSide();
  $$('#sideTabs button').forEach(b => b.classList.toggle('on', b.dataset.k === kindKey));
  const body = $('#sideBody');
  if (body.dataset.k !== kindKey) { body.dataset.k = kindKey; memberPanel(body, kindKey); }
  if (mark) panels[kindKey].select(mark);
  if (fromUser) { const m = MODES.find(x => x[2] === kindKey)[0]; if (m !== mode) setMode(m, true); }
}
function onPanelMark(kindKey, mark) {
  const m = MODES.find(x => x[2] === kindKey); if (!m) return;
  if (m[0] !== mode) setMode(m[0], true);
  loadMarks(mark); $('#markBox').value = mark;
  if (!Cur()) return;
  const items = allItems().filter(o => o.Mark === mark && kindOf(o) === m[0]);
  if (selectMode) { sel = items; showSel(false); } else { hover = items; drawOverlay(); }
  status(`${m[1]} ${mark}: วางอยู่ในผังนี้ ${items.length} ตำแหน่ง`);
}
let dpTimer = null; function drawPlanSoon() { clearTimeout(dpTimer); dpTimer = setTimeout(() => drawPlan(), 300); }

// ------------------------------------------------------------------ v1.14.8 continuous beam bar table (RCDC):
// every span LEFT / MID / RIGHT, top + bottom layers (default 2 + 2, + / − Layer), stirrups, As req / prov
const BAR_PRESETS = ['', '2-DB12', '2-DB16', '3-DB16', '4-DB16', '2-DB20', '3-DB20', '4-DB20', '5-DB20', '2-DB25', '3-DB25', '4-DB25', '5-DB25', '2-DB28', '3-DB28'];
const TIE_PRESETS = ['RB6@150', 'RB9@100', 'RB9@150', 'RB9@200', 'DB10@100', 'DB10@150', 'DB10@200', 'DB12@100', 'DB12@150'];
async function cbTable(host, t, onChange, action) {
  let box = host.querySelector(':scope > .cbBox');
  if (!box) { box = document.createElement('div'); box.className = 'cbBox'; box.style.cssText = 'grid-column:1/-1;margin-top:8px;overflow:auto'; host.append(box); }
  let r;
  try { r = await api('cbSync', { type: t, action: action || '' }); } catch (e) { box.innerHTML = `<p class="mut">${esc(e.message)}</p>`; return; }
  for (const key of Object.keys(t)) if (!(key in r.type)) delete t[key];
  Object.assign(t, r.type);
  if (action) onChange();
  const nt = r.nTop, nb = r.nBot, des = r.design;
  const dl = `<datalist id="cbBars">${BAR_PRESETS.map(v => `<option value="${v}">`).join('')}</datalist><datalist id="cbTies">${TIE_PRESETS.map(v => `<option value="${v}">`).join('')}</datalist>`;
  const btn = (a, txt, en, tip) => `<button data-cb="${a}" ${en ? '' : 'disabled'} title="${tip}" style="margin:0 2px">${txt}</button>`;
  let h = `${dl}<div style="margin:4px 0;display:flex;flex-wrap:wrap;gap:4px;align-items:center">
    <b style="color:#a00">Layer เหล็กบน: ${nt}</b>${btn('addTop', '+ เพิ่ม Layer บน', nt < 4, 'สูงสุด 4')}${btn('delTop', '− ลบ Layer บน', nt > 1, 'ลบชั้นบนสุดท้าย (ล้างเหล็กชั้นนี้ทุกหน้าตัด)')}
    <b style="color:#00a;margin-left:8px">Layer เหล็กล่าง: ${nb}</b>${btn('addBot', '+ เพิ่ม Layer ล่าง', nb < 4, 'สูงสุด 4')}${btn('delBot', '− ลบ Layer ล่าง', nb > 1, 'ลบชั้นล่างสุดท้าย (ล้างเหล็กชั้นนี้ทุกหน้าตัด)')}
    ${des ? btn('auto', '⚙ Auto ตาม As', true, 'จัดเหล็กจาก As required ทุกหน้าตัด') : ''}</div>
    <table class="cbt" style="border-collapse:collapse;font-size:12px"><tr><th>SEC.</th><th>ตำแหน่ง</th>`;
  for (let l = 1; l <= nt; l++) h += `<th style="color:#a00">TOP L${l}</th>`;
  for (let l = 1; l <= nb; l++) h += `<th style="color:#00a">BOT L${l}</th>`;
  h += `<th>ปลอก</th>${des ? '<th>Mu t·m</th><th>As บน req / prov</th><th>As ล่าง req / prov</th>' : ''}</tr>`;
  t.Sections.forEach((q, i) => {
    const row = r.rows[i], bg = row.mid ? '#f4f8ff' : '#fff7ee';
    h += `<tr style="background:${bg}"><td>${i + 1}</td><td style="white-space:nowrap;padding:0 6px">${esc(row.where)} – ${esc(row.label)}</td>`;
    for (let l = 1; l <= nt; l++) h += `<td><input data-i="${i}" data-f="T${l}" list="cbBars" value="${esc(q['T' + l] || '')}" style="width:76px"></td>`;
    for (let l = 1; l <= nb; l++) h += `<td><input data-i="${i}" data-f="B${l}" list="cbBars" value="${esc(q['B' + l] || '')}" style="width:76px"></td>`;
    h += `<td><input data-i="${i}" data-f="Stirrup" list="cbTies" value="${esc(q.Stirrup || '')}" style="width:84px"></td>`;
    if (des) h += `<td style="text-align:right;padding:0 6px">${(q.Mu || 0).toFixed(2)}</td><td style="color:${row.topOk ? '#080' : '#c00'};font-weight:600;padding:0 6px">${(q.AsReqTop || 0).toFixed(2)} / ${row.asTop.toFixed(2)}</td><td style="color:${row.botOk ? '#080' : '#c00'};font-weight:600;padding:0 6px">${(q.AsReqBot || 0).toFixed(2)} / ${row.asBot.toFixed(2)}</td>`;
    h += '</tr>';
  });
  h += `</table><p class="mut" style="margin:4px 0">จำนวน-ขนาด เช่น 3-DB20 (ว่าง = ไม่มี) • ทุกช่วงมีหน้าตัด ซ้าย / กลาง / ขวา • เหล็กบนเหนือเสาใช้ค่ามากของสองข้าง • L1 = ชั้นนอกสุด</p>`;
  box.innerHTML = h;
  box.onclick = e => {
    const a = e.target.closest('[data-cb]')?.dataset.cb; if (!a) return;
    if ((a === 'delTop' || a === 'delBot')) {
      const f = (a === 'delTop' ? 'T' : 'B') + (a === 'delTop' ? nt : nb);
      const used = t.Sections.filter(q => (q[f] || '').trim()).length;
      if (used && !confirm(`เหล็ก${a === 'delTop' ? 'บน' : 'ล่าง'} L${f.slice(1)} มีอยู่ ${used} หน้าตัด – ลบ Layer นี้และล้างเหล็กชั้นนี้ทุกหน้าตัด?`)) return;
    }
    if (typeof snapshot === 'function') snapshot();
    cbTable(host, t, onChange, a);
  };
  box.onchange = e => {
    const el = e.target.closest('input[data-f]'); if (!el) return;
    t.Sections[+el.dataset.i][el.dataset.f] = el.value.trim();
    onChange(); cbTable(host, t, onChange);
  };
}

// ------------------------------------------------------------------ section popup (double-click)
function editType(kindKey, mark) {
  const k = S.kinds.find(x => x.key === kindKey), i = P[kindKey].findIndex(t => t.Mark === mark);
  if (i < 0) { status('ไม่พบ Type ' + mark); return; }
  const before = JSON.stringify(P), t = P[kindKey][i];
  $('#dlgHead').textContent = `แก้ไขหน้าตัด ${k.label} ${mark}`;
  let tm = null;
  const pv = () => { clearTimeout(tm); tm = setTimeout(async () => { const r = await api('preview', { project: P, kind: kindKey, index: i }); $('#dlgPrev').innerHTML = r.svg; $('#dlgPrev svg')?.removeAttribute('width'); $('#dlgPrev svg')?.removeAttribute('height'); }, 200); };
  const box = document.createElement('div'); box.className = 'form'; box.style.gridTemplateColumns = 'minmax(0,1fr)';
  $('#dlgForm').innerHTML = ''; $('#dlgForm').append(box);
  renderForm(box, t, k.fields, () => { pv(); if (kindKey === 'ContinuousBeams') cbTable(box, t, pv); }); pv();
  if (kindKey === 'ContinuousBeams') cbTable(box, t, pv);   // v1.14.8
  $('#dlg').classList.add('on');
  $('#dlgOk').onclick = () => { $('#dlg').classList.remove('on'); undo.push(before); persist(); panels[kindKey]?.refresh(); loadMarks(); drawPlan(); status(`บันทึก ${k.label} ${t.Mark} แล้ว`); };
  $('#dlgCancel').onclick = () => { $('#dlg').classList.remove('on'); P = JSON.parse(before); refreshAll(); };
}

// ------------------------------------------------------------------ output tab: sheets + preview + DXF
const SHEET_FIELDS = ['SheetMode', 'SheetSize', 'TitleBlock', 'AutoScale', 'SheetAutoUpsize', 'PlanScale', 'DetailScale', 'SheetPrefix', 'SheetCompany', 'SheetOwner', 'SheetEngineer', 'SheetDrawnBy', 'SheetCheckedBy', 'SheetDate', 'DraftingStandard'];
async function buildOut() {
  renderForm($('#sheetForm'), P.Settings, S.settings.filter(f => SHEET_FIELDS.includes(f.name)), () => { persist(); buildOutSoon(); }, false);
  status('กำลังสร้างชุดแบบ…');
  const r = await api('build', { project: P });
  $('#outPrev').innerHTML = r.svg; const s = $('#outPrev svg'); s.removeAttribute('width'); s.removeAttribute('height'); panZoom(s);
  $('#warn').innerHTML = (r.sheets.length ? `<b>${r.sheets.length} แผ่น:</b> ` + r.sheets.map(x => `${esc(x.name)} ${esc(x.paper)} 1:${x.scale}`).join(', ') + '<br>' : `<b>${r.drawings.length} แบบ</b> (ไม่ใช้กรอบ)<br>`)
    + (r.warnings.length ? `<span style="color:var(--bad)">${r.warnings.map(esc).join('<br>')}</span>` : '<span style="color:var(--ok)">✔ ไม่มีคำเตือน</span>');
  $('#dwgRows').innerHTML = r.drawings.map(d => `<tr><td style="width:56px"><input data-k="${esc(d.key)}" value="${P.SheetAssign?.[d.key] || ''}" inputmode="numeric"></td><td>${esc(d.sheet || '-')}</td><td>${esc(d.category)}</td><td>${esc(d.title)}</td><td>${d.scale}</td></tr>`).join('');
  status(`ชุดแบบ ${r.drawings.length} แบบ`);
}
let boTimer = null; function buildOutSoon() { clearTimeout(boTimer); boTimer = setTimeout(buildOut, 400); }
function panZoom(s) {
  let v = s.getAttribute('viewBox').split(' ').map(Number); const v0 = v.slice(); const set = () => s.setAttribute('viewBox', v.join(' '));
  s.addEventListener('wheel', e => { e.preventDefault(); const r = s.getBoundingClientRect(), sc = Math.max(v[2] / r.width, v[3] / r.height), ox = v[0] + (v[2] - r.width * sc) / 2, oy = v[1] + (v[3] - r.height * sc) / 2; const mx = ox + (e.clientX - r.left) * sc, my = oy + (e.clientY - r.top) * sc, k = e.deltaY > 0 ? 1.15 : 1 / 1.15; v = [mx - (mx - v[0]) * k, my - (my - v[1]) * k, v[2] * k, v[3] * k]; set(); }, { passive: false });
  let d = null; s.addEventListener('pointerdown', e => { d = { x: e.clientX, y: e.clientY, v: v.slice() }; s.setPointerCapture(e.pointerId); });
  s.addEventListener('pointermove', e => { if (!d) return; const r = s.getBoundingClientRect(), sc = Math.max(v[2] / r.width, v[3] / r.height); v[0] = d.v[0] - (e.clientX - d.x) * sc; v[1] = d.v[1] - (e.clientY - d.y) * sc; set(); });
  s.addEventListener('pointerup', () => d = null); s.addEventListener('dblclick', () => { v = v0.slice(); set(); });
}
function bindOut() {
  $('#dwgRows').addEventListener('change', e => { const k = e.target.dataset.k; if (!k) return; const n = parseInt(e.target.value, 10); P.SheetAssign = P.SheetAssign || {}; if (n > 0) { P.SheetAssign[k] = n; if (P.Settings.SheetMode !== 'Manual') P.Settings.SheetMode = 'Manual'; } else delete P.SheetAssign[k]; persist(); buildOut(); });
  $('#oAuto').onclick = () => { P.SheetAssign = {}; P.Settings.SheetMode = 'Auto'; persist(); buildOut(); };
  $('#oNone').onclick = () => { P.Settings.SheetMode = 'None'; persist(); buildOut(); };
  $('#oLock').onclick = async () => { if (P.Settings.SheetMode === 'None') P.Settings.SheetMode = 'Auto'; const r = await api('build', { project: P }); const nums = {}; for (const s of r.sheets) nums[s.name] = s.no; P.SheetAssign = {}; for (const d of r.drawings) if (nums[d.sheet]) P.SheetAssign[d.key] = nums[d.sheet]; P.Settings.SheetMode = 'Manual'; persist(); buildOut(); };
}

// ------------------------------------------------------------------ files: open / save / DXF (downloads capability in the Claude viewer, else a normal download)
let downloads; (async () => { try { downloads = await window.claude?.use?.('downloads'); } catch (e) {} })();
async function saveFile(filename, text, type) {
  try { if (downloads) { await downloads.save({ filename, data: new Blob([text], { type }) }); status('บันทึก ' + filename); return; } } catch (e) { status('ไม่ได้บันทึก: ' + (e.message || e)); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = filename; document.body.append(a); a.click(); a.remove(); status('ดาวน์โหลด ' + filename);
}
function bindTop() {
  const load = async name => { snapshot(); P = await api('sample', { name }); plan = 0; sel = []; refreshAll(); status('โหลด ' + name); };
  $('#bNew').onclick = () => load('empty'); $('#bSample').onclick = () => load('sample'); $('#bWh').onclick = () => load('warehouse');
  $('#bOpen').onclick = () => $('#fOpen').click();
  $('#fOpen').onchange = async () => { const f = $('#fOpen').files[0]; if (!f) return; try { snapshot(); P = JSON.parse(await f.text()); plan = 0; sel = []; refreshAll(); status('เปิด ' + f.name); } catch (e) { status('เปิดไฟล์ไม่ได้: ' + e.message); } $('#fOpen').value = ''; };
  $('#bSave').onclick = () => saveFile((P.Settings.ProjectName || 'project').replace(/[^\w฀-๿-]+/g, '_') + '.sdproj', JSON.stringify(P, null, 2), 'application/json');
  $('#bUndo').onclick = doUndo;
  $('#bSheets').onclick = () => showView('vOut');
  $('#bDxf').onclick = async () => { status('กำลังสร้าง DXF…'); const r = await api('dxf', { project: P }); await saveFile(r.name, r.dxf, 'application/dxf'); status(`DXF ${r.drawings} แบบ — เปิดใน AutoCAD ได้ทันที`); };
  $('#tabs').onclick = e => { const b = e.target.closest('[data-v]'); if (b) showView(b.dataset.v); };
  // v1.10.0 ETABS link: .e2k (+ ETABS design CSV) → Thai design → project, or a Thai example model
  let etRep = '', etE2k = '', etName = 'model', etCalc = '';
  const etDone = (r, name) => { snapshot(); P = r.project; plan = 0; sel = []; etRep = r.report; etE2k = r.e2k || etE2k; etName = name.replace(/\.e2k$/i, ''); $('#repBody').textContent = r.report; etCalc = r.calcHtml || ''; if (etCalc) { $('#calcFrame').srcdoc = etCalc; $('#calcFrame').style.display = 'block'; $('#repBody').style.display = 'none'; } refreshAll(); { const f = MODES.find(m => (P[m[2]] || []).length); if (f && !(P[kindOfMode(mode)] || []).length) setMode(f[0]); } status(`ETABS ${name}: ออกแบบโดย ${r.designedBy} – ${r.allPass ? 'ผ่านทุกชิ้นส่วน' : 'มีชิ้นส่วนไม่ผ่าน (ดูแท็บ 4)'}`); };
  $('#bRedesign').onclick = async () => {   // v1.12.0 Redesign round trip
    if (!P.Etabs) return status('โครงการนี้ไม่ได้มาจาก ETABS – นำเข้า .e2k หรือเลือกตัวอย่าง ETABS ก่อน แล้วแก้หน้าตัดในแท็บ 1');
    status('Redesign: เขียนหน้าตัดกลับเข้าโมเดล ETABS แล้วออกแบบใหม่ …');
    try {
      const r = await api('etabsRedesign', { project: P }); const nm = etName.replace(/_REDESIGN$/, '') + '_REDESIGN';
      etDone(r, nm + '.e2k'); etE2k = r.e2k; showView('vRep');
      status(`Redesign รอบที่ ${r.round}: ${r.changes.length} การแก้ไข${r.changes.length ? ' – ' + r.changes.slice(0, 3).join('; ') : ''} • ${r.allPass ? 'ผ่านทุกชิ้นส่วน' : 'มีชิ้นส่วนไม่ผ่าน'} • ดาวน์โหลด ${nm}.e2k ไป Run บน ETABS ได้ (ปุ่ม ⬇ .e2k)`);
    } catch (x) { status('Redesign ไม่สำเร็จ: ' + (x.message || x)); }
  };
  window.sdEtabsLoad = async (e2k, name, view = 'vRep') => { etE2k = e2k; etDone(await api('etabsImport', { e2k, name }), name); showView(view); };   // v1.12.0   // v1.12.0 Model tab → detailing / calc report
  $('#bEtabs').onclick = () => $('#fEtabs').click();
  $('#fEtabs').onchange = async () => {
    const fs = [...$('#fEtabs').files]; $('#fEtabs').value = '';
    const e = fs.find(f => /\.(e2k|\$et)$/i.test(f.name)); if (!e) { status('เลือกไฟล์ .e2k อย่างน้อย 1 ไฟล์'); return; }
    status('กำลังวิเคราะห์และออกแบบ ' + e.name + ' …');
    try { etE2k = await e.text(); const csv = await Promise.all(fs.filter(f => /\.csv$/i.test(f.name)).map(async f => ({ name: f.name, text: await f.text() }))); etDone(await api('etabsImport', { e2k: etE2k, name: e.name, csv }), e.name); }
    catch (x) { status('นำเข้า ETABS ไม่สำเร็จ: ' + (x.message || x)); }
  };
  $('#sEtEx').onchange = async () => { const n = $('#sEtEx').value; $('#sEtEx').value = ''; if (!n) return; status('กำลังสร้างโมเดล ETABS ตัวอย่างและออกแบบ ' + n + ' …'); try { etDone(await api('etabsExample', { name: n }), n + '.e2k'); } catch (x) { status('ไม่สำเร็จ: ' + (x.message || x)); } };
  // v1.10.1 รูปเล่มรายการคำนวณ: print the report frame (browser → Save as PDF); fall back to downloading the HTML
  $('#bCalcPrint').onclick = () => {
    if (!etCalc) return status('ยังไม่มีรายการคำนวณ – นำเข้าไฟล์ ETABS (.e2k) หรือเลือกตัวอย่าง');
    try { const w = $('#calcFrame').contentWindow; w.focus(); w.print(); status('เลือกเครื่องพิมพ์ "Save as PDF / บันทึกเป็น PDF" เพื่อได้ไฟล์ PDF'); }
    catch (e) { saveFile(etName + '_CALC_REPORT.html', etCalc, 'text/html'); status('เบราว์เซอร์ไม่อนุญาตให้พิมพ์จากหน้านี้ – ดาวน์โหลด HTML แล้วเปิดสั่งพิมพ์ (Ctrl+P) เป็น PDF'); }
  };
  $('#bCalcHtml').onclick = () => etCalc ? saveFile(etName + '_CALC_REPORT.html', etCalc, 'text/html') : status('ยังไม่มีรายการคำนวณ');
  $('#bRepMd').onclick = () => etRep ? saveFile(etName + '_DESIGN.md', etRep, 'text/markdown') : status('ยังไม่มีรายการคำนวณ');
  $('#bE2k').onclick = () => etE2k ? saveFile(etName + '.e2k', etE2k, 'text/plain') : status('ยังไม่มีไฟล์ .e2k');
  $('#connKinds').onclick = e => { const b = e.target.closest('[data-k]'); if (!b) return; $$('#connKinds button').forEach(x => x.classList.toggle('on', x === b)); for (const k of ['Connections', 'Stairs', 'Walls', 'ContinuousBeams']) delete panels[k]; $('#connBody').innerHTML = ''; $('#connBody').dataset.k = b.dataset.k; memberPanel($('#connBody'), b.dataset.k); };
}
function showView(v) {
  if (v === 'vSet') return sideX('ตั้งค่า'); if (v === 'vConn') return sideX('จุดต่อ');   // v1.15.0: side panel tabs like the plugin
  if (CENTER.includes(v) && (curView !== v || !openViews.includes(v))) { if (!openViews.includes(v)) openViews.push(v); curView = v; renderViews(); }
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); $$('.view').forEach(x => x.classList.toggle('on', x.id === v));
  if (v === 'vOut') buildOut();
  if (v === 'vSet') renderForm($('#setForm'), P.Settings, S.settings, async () => { persist(); storyList = await api('stories', { project: P }); });
  if (v === 'vConn' && !$('#connBody').dataset.k) { $('#connBody').dataset.k = 'Connections'; memberPanel($('#connBody'), 'Connections'); }
  if (v === 'vPlan') setVb();
  if (v === 'v3d') draw3d();
  if (v === 'vFree') freeOpen();
}
function refreshAll() {
  P.Stairs ??= []; P.Walls ??= [];   // v1.10.0 projects saved by older versions
  plan = Math.min(plan, Math.max(0, P.Plans.length - 1));
  for (const k of Object.keys(panels)) delete panels[k];
  $('#sideBody').dataset.k = ''; $('#connBody').innerHTML = ''; $('#connBody').dataset.k = '';
  loadPlanList(); loadPlanFields(); setMode(mode); persist(); drawPlan(true);
  const v = $$('.view').find(x => x.classList.contains('on'))?.id; if (v && v !== 'vPlan') showView(v);
}

// ------------------------------------------------------------------ v1.17.0 โหมดวาดแบบอิสระ – ชิ้นส่วนคอนกรีต (= หน้าต่าง SDFREE ของปลั๊กอิน)
// เครื่องมือซ้าย • แผ่นวาดกลาง (คลิกซ้าย = จุด, คลิกขวา/Enter = จบเส้น, Esc = ยกเลิก, ล้อ = ซูม, ปุ่มกลาง/Shift+ลาก = เลื่อน) • รายการ + ฟอร์มขวา
// วาดด้วย Core FreeConcreteGenerator (api freeSvg) ตัวเดียวกับปลั๊กอิน
const FD = { schema: null, tool: null, clicks: [], sel: null, vb: null, world: null, mouse: null, busy: false, again: false, pan: null };
const fdKind = k => FD.schema.kinds.find(x => x.kind === k);
const fdSheet = () => { P.Free ??= { Name: 'FREE DRAWING', Scale: 25, Snap: 25, NextId: 1, Items: [] }; P.Free.Items ??= []; return P.Free; };
const fdPayload = it => it.Section || it.Shape || it.Footing || it.PileCap || it.Column || it.Beam || it.Slab || it.Stair || it.Wall;
function fdLabel(it) { const t = fdPayload(it) || {}; const k = fdKind(it.Kind); return `#${it.Id}  ${k ? k.label : it.Kind}${t.Mark ? '  ' + t.Mark : t.Title ? '  ' + t.Title : t.Text ? '  ' + t.Text : ''}`; }
async function freeOpen() {
  if (!FD.schema) {
    FD.schema = await api('freeSchema', {});
    const tb = $('#fdTools'); let h = '<h4>ชิ้นส่วนพารามิเตอร์ (คลิก 1 จุด = มุมบนซ้าย)</h4>';
    for (const k of FD.schema.kinds.filter(x => x.parametric)) h += `<button data-k="${k.kind}">${esc(k.label)}</button>`;
    h += '<h4>วาดอิสระ (งานคอนกรีต)</h4>';
    for (const k of FD.schema.kinds.filter(x => !x.parametric)) h += `<button data-k="${k.kind}">${esc(k.label)}</button>`;
    h += '<p>คลิกซ้าย = วางจุด (Snap ตามค่าที่ตั้ง)<br>เส้นขอบ/เหล็กเสริม: คลิกขวา หรือ Enter = จบ<br>Esc = ยกเลิกเครื่องมือ • Del = ลบรายการ<br>ปุ่มกลาง / Shift+ลาก = เลื่อน, ล้อ = ซูม<br>Shift ค้าง = ไม่จับ Ortho</p>';
    tb.innerHTML = h;
    tb.onclick = e => { const b = e.target.closest('[data-k]'); if (b) fdTool(FD.tool === b.dataset.k ? null : b.dataset.k); };
    $('#fdBtns').onclick = e => { const b = e.target.closest('[data-f]'); if (b) fdBtn(b.dataset.f); };
    const cv = $('#fdCv');
    cv.addEventListener('pointerdown', fdDown); cv.addEventListener('pointermove', fdMove); cv.addEventListener('pointerup', fdUp);
    cv.addEventListener('contextmenu', e => e.preventDefault());
    cv.addEventListener('wheel', fdWheel, { passive: false });
    document.addEventListener('keydown', fdKey);
  }
  renderForm($('#fdSheet'), fdSheet(), FD.schema.sheet, () => { persist(); fdDraw(); }, false);
  fdDraw(true);
}
function fdTool(k) {
  FD.tool = k; FD.clicks = [];
  $$('#fdTools button').forEach(b => b.classList.toggle('on', b.dataset.k === k)); fdOverlay(); fdHint();
}
function fdHint() {
  const m = FD.mouse ? `   X ${FD.mouse[0].toFixed(0)}  Y ${FD.mouse[1].toFixed(0)}` : '';
  $('#fdXY').textContent = m.trim();
  if (!FD.tool) return status(`วาดแบบอิสระ: เลือกเครื่องมือทางซ้าย หรือคลิกรายการเพื่อแก้ไข – ${fdSheet().Items.length} รายการ, 1:${fdSheet().Scale}`);
  const k = fdKind(FD.tool), n = FD.clicks.length;
  const w = k.clicks === 1 ? 'คลิกจุดวาง' : k.clicks === 2 ? (n === 0 ? (k.kind === 'Label' ? 'คลิกจุดที่ชี้' : 'คลิกจุดแรก') : (k.kind === 'Label' ? 'คลิกตำแหน่งข้อความ' : 'คลิกจุดที่สอง'))
    : n < 2 ? `คลิกจุดที่ ${n + 1}` : `คลิกจุดถัดไป หรือคลิกขวา/Enter = จบ (${n} จุด)`;
  status(`${k.label}: ${w}  (Esc = ยกเลิก)`);
}
async function fdDraw(fit = false) {
  if (FD.busy) { FD.again = true; return; } FD.busy = true;
  try {
    const r = await api('freeSvg', { project: P });
    FD.world = r; const cv = $('#fdCv'), xy = $('#fdXY');
    const w = r.maxX - r.minX, h = r.maxY - r.minY;
    const svg = r.svg || `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${r.minX} ${-r.maxY} ${w} ${h}"></svg>`;
    const keep = !fit && FD.vb ? FD.vb : null;
    cv.innerHTML = svg; cv.append(xy);
    const s = cv.querySelector('svg'); s.removeAttribute('width'); s.removeAttribute('height');
    s.insertAdjacentHTML('beforeend', '<g id="fdSelG" fill="none" stroke="#4fc3ff" stroke-dasharray="40 25"></g><g id="fdOv" fill="none" stroke="#ff5050"></g>');
    if (keep) s.setAttribute('viewBox', keep.join(' ')); FD.vb = s.getAttribute('viewBox').split(/[\s,]+/).map(Number);
    $('#fdBars').textContent = r.bars.length ? 'ความยาวตัดเหล็ก (รวมขอ ACI): ' + r.bars.map(b => `#${b.id} ${b.size} = ${b.cut} mm`).join(',  ') : '';
    if (r.warnings.length) status('! ' + r.warnings.join('  |  '));
    fdList(); fdSelBox(); fdOverlay();
  } catch (e) { status(e.message); }
  finally { FD.busy = false; if (FD.again) { FD.again = false; fdDraw(); } }
}
function fdList() {
  const sh = fdSheet();
  $('#fdList').innerHTML = sh.Items.map(it => `<div data-id="${esc(it.Id)}" class="${FD.sel === it.Id ? 'on' : ''}">${esc(fdLabel(it))}</div>`).join('');
  $('#fdList').onclick = e => { const d = e.target.closest('[data-id]'); if (d) fdSelect(d.dataset.id); };
}
function fdSelect(id) {
  FD.sel = id; const it = fdSheet().Items.find(x => x.Id === id);
  $$('#fdList div').forEach(d => d.classList.toggle('on', d.dataset.id === id));
  const box = $('#fdItem');
  if (!it) { box.innerHTML = ''; fdSelBox(); return; }
  const k = fdKind(it.Kind);
  renderForm(box, fdPayload(it), k.fields, () => { persist(); fdDraw(); });
  fdSelBox();
}
function fdSelBox() {
  const g = document.getElementById('fdSelG'); if (!g || !FD.world) return; g.innerHTML = '';
  const b = FD.world.items.find(x => x.key === 'FREE:' + FD.sel); if (!b) return;
  const sw = (FD.vb ? FD.vb[2] : 1000) / 500;
  g.setAttribute('stroke-width', sw); g.setAttribute('stroke-dasharray', `${sw * 6} ${sw * 4}`);
  g.innerHTML = `<rect x="${b.minX - sw * 4}" y="${-b.maxY - sw * 4}" width="${b.maxX - b.minX + sw * 8}" height="${b.maxY - b.minY + sw * 8}"/>`;
}
function fdWorld(e) {
  const s = $('#fdCv svg'); if (!s) return [0, 0];
  const pt = s.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  const q = pt.matrixTransform(s.getScreenCTM().inverse()); return [q.x, -q.y];
}
function fdSnap(p, shift) {
  const st = +fdSheet().Snap > 0 ? +fdSheet().Snap : 1; let x = Math.round(p[0] / st) * st, y = Math.round(p[1] / st) * st;
  if (FD.clicks.length && !shift && !['Label', 'Stirrup', 'BarDots'].includes(FD.tool)) {
    const l = FD.clicks[FD.clicks.length - 1]; if (Math.abs(x - l[0]) >= Math.abs(y - l[1])) y = l[1]; else x = l[0];
  }
  return [x, y];
}
function fdOverlay() {
  const g = document.getElementById('fdOv'); if (!g) return; g.innerHTML = '';
  if (!FD.tool || !FD.clicks.length || !FD.mouse) return;
  const pts = [...FD.clicks, FD.mouse]; const sw = (FD.vb ? FD.vb[2] : 1000) / 400; g.setAttribute('stroke-width', sw);
  if (FD.tool === 'Stirrup' || (FD.tool === 'Outline' && pts.length === 2)) {
    const [a, b] = [pts[0], pts[pts.length - 1]];
    g.innerHTML = `<polygon points="${a[0]},${-a[1]} ${b[0]},${-a[1]} ${b[0]},${-b[1]} ${a[0]},${-b[1]}"/>`;
  } else g.innerHTML = `<polyline points="${pts.map(p => `${p[0]},${-p[1]}`).join(' ')}"/>`;
}
async function fdFinish() {
  const pts = FD.clicks; FD.clicks = []; fdOverlay(); snapshot();
  try {
    const r = await api('freeAdd', { project: P, kind: FD.tool, pts });
    P.Free = r.project.Free; persist(); FD.sel = r.id; await fdDraw(); fdSelect(r.id);
    status(`เพิ่ม ${fdLabel(P.Free.Items.find(x => x.Id === r.id))} แล้ว – แก้ค่าได้ในฟอร์มทางขวา`);
  } catch (e) { status(e.message); }
}
function fdDown(e) {
  const cv = $('#fdCv'); cv.focus?.();
  if (e.button === 1 || (e.button === 0 && e.shiftKey && !FD.tool)) { FD.pan = { x: e.clientX, y: e.clientY, vb: FD.vb.slice() }; cv.setPointerCapture(e.pointerId); e.preventDefault(); return; }
  const w = fdWorld(e);
  if (!FD.tool) { if (e.button === 0) fdPick(w); return; }
  const k = fdKind(FD.tool);
  if (e.button === 2) { if (k.clicks < 0 && FD.clicks.length >= 2) fdFinish(); else { FD.clicks = []; fdOverlay(); } fdHint(); return; }
  if (e.button !== 0) return;
  FD.clicks.push(fdSnap(w, e.shiftKey));
  if (k.clicks > 0 && FD.clicks.length >= k.clicks) fdFinish(); else { fdOverlay(); fdHint(); }
}
function fdMove(e) {
  if (FD.pan) {
    const s = $('#fdCv svg'), r = s.getBoundingClientRect(), k = Math.max(FD.pan.vb[2] / r.width, FD.pan.vb[3] / r.height);
    FD.vb = [FD.pan.vb[0] - (e.clientX - FD.pan.x) * k, FD.pan.vb[1] - (e.clientY - FD.pan.y) * k, FD.pan.vb[2], FD.pan.vb[3]];
    s.setAttribute('viewBox', FD.vb.join(' ')); return;
  }
  FD.mouse = fdSnap(fdWorld(e), e.shiftKey); fdOverlay(); fdHint();
}
function fdUp(e) { if (FD.pan) { FD.pan = null; $('#fdCv').releasePointerCapture?.(e.pointerId); } }
function fdWheel(e) {
  e.preventDefault(); const s = $('#fdCv svg'); if (!s || !FD.vb) return;
  const w = fdWorld(e), f = e.deltaY > 0 ? 1.2 : 1 / 1.2, sx = w[0], sy = -w[1];
  FD.vb = [sx - (sx - FD.vb[0]) * f, sy - (sy - FD.vb[1]) * f, FD.vb[2] * f, FD.vb[3] * f];
  s.setAttribute('viewBox', FD.vb.join(' ')); fdSelBox();
}
function fdPick(w) {
  const tol = (FD.vb ? FD.vb[2] : 1000) / 150; let best = null, ba = Infinity;
  for (const b of FD.world?.items || []) {
    if (w[0] < b.minX - tol || w[0] > b.maxX + tol || w[1] < b.minY - tol || w[1] > b.maxY + tol) continue;
    const a = (b.maxX - b.minX + 2 * tol) * (b.maxY - b.minY + 2 * tol); if (a < ba) { ba = a; best = b; }
  }
  fdSelect(best ? best.key.slice(5) : null);
}
function fdKey(e) {
  if (curView !== 'vFree' || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || '')) return;
  if (e.key === 'Escape') { fdTool(null); e.preventDefault(); }
  else if (e.key === 'Enter' && FD.tool && fdKind(FD.tool).clicks < 0 && FD.clicks.length >= 2) { fdFinish(); e.preventDefault(); }
  else if (e.key === 'Delete') { fdBtn('del'); e.preventDefault(); }
}
async function fdBtn(a) {
  const sh = fdSheet(), i = sh.Items.findIndex(x => x.Id === FD.sel), it = sh.Items[i];
  if (a === 'fit') return fdDraw(true);
  if (a === 'dxf') { status('กำลังสร้าง DXF…'); const r = await api('freeDxf', { project: P }); return saveFile((sh.Name || 'FREE').replace(/[^\w฀-๿-]+/g, '_') + '.dxf', r.dxf, 'application/dxf'); }
  if (a === 'sample') { if (sh.Items.length && !confirm('แทนที่แผ่นวาดอิสระด้วยตัวอย่าง?')) return; snapshot(); P.Free = (await api('freeSample', { project: P })).Free; persist(); FD.sel = null; $('#fdItem').innerHTML = ''; renderForm($('#fdSheet'), fdSheet(), FD.schema.sheet, () => { persist(); fdDraw(); }, false); return fdDraw(true); }
  if (a === 'clear') { if (!sh.Items.length || !confirm('ลบทุกรายการบนแผ่นวาดอิสระ?')) return; snapshot(); sh.Items = []; FD.sel = null; $('#fdItem').innerHTML = ''; persist(); return fdDraw(true); }
  if (!it) return status('เลือกรายการก่อน');
  snapshot();
  if (a === 'del') { sh.Items.splice(i, 1); FD.sel = null; $('#fdItem').innerHTML = ''; }
  if (a === 'copy') {
    const c = JSON.parse(JSON.stringify(it)); c.Id = String(sh.NextId++);
    const b = FD.world?.items.find(x => x.key === 'FREE:' + it.Id); c.X += Math.round(b ? Math.max(500, b.maxX - b.minX + 10 * sh.Scale) : 1000);
    const t = fdPayload(c); if (t && t.Mark) t.Mark += "'"; sh.Items.push(c); FD.sel = c.Id;
  }
  if (a === 'up' && i > 0) sh.Items.splice(i - 1, 0, sh.Items.splice(i, 1)[0]);
  if (a === 'down' && i < sh.Items.length - 1) sh.Items.splice(i + 1, 0, sh.Items.splice(i, 1)[0]);
  persist(); await fdDraw(); if (FD.sel) fdSelect(FD.sel);
}
// ------------------------------------------------------------------ v1.15.0 SDB window: the SAME menu bar, toolbars, Model Explorer,
// view tabs and side panel strip as the AutoCAD plugin (MainWindow). Menus/toolbars/side tabs come from Core SdbLayout (api 'sdbLayout'),
// so a menu change in the plugin appears here too. Every command id has a handler in SDB_CMDS (or plan:/side:/sections:) – test "SDB sync".
let L = null, curView = 'vPlan'; const openViews = ['vPlan'];
const CENTER = ['vPlan', 'v3d', 'vOut', 'vRep', 'vModel', 'vFree'];
const VTITLE = { vPlan: () => 'Plan View – ' + (Cur()?.Name || '(ไม่มีผัง)'), v3d: () => '3-D View', vOut: () => 'Drawing Set Preview', vRep: () => 'ETABS Design Report', vModel: () => 'Model (SDMODEL)', vFree: () => 'วาดแบบอิสระ (SDFREE)' };
const SIDE_MEMBER = { 'ฐานรากแผ่': 'Footings', 'ฐานรากเข็ม': 'PileCaps', 'เสา': 'Columns', 'คาน': 'Beams', 'พื้น': 'Slabs', 'โครงถัก': 'Trusses', 'คานต่อเนื่อง': 'ContinuousBeams' };
const onlyPlugin = n => status(`${n}: ใช้ได้ในปลั๊กอิน AutoCAD – บนเว็บใช้ ⬇ ส่งออก DXF แล้วเปิดใน AutoCAD`);
const clickId = id => $(id)?.click();
const inPlan = f => () => { openView('vPlan'); f(); };
const drawKind = m => inPlan(() => { setMode(m); clickId('#aPlace'); });
const selTool = f => inPlan(() => { clickId('#aSelect'); f(); });
const needGroup = f => () => { if (!$('#group').value.trim()) { openView('vPlan'); $('#group').focus(); return status('พิมพ์ชื่อกลุ่ม (Group) ในช่อง "กลุ่ม" ทางซ้ายก่อน'); } f(); };
const PLAN_CMDS = {
  'draw-footing': drawKind('Footing'), 'draw-pilecap': drawKind('PileCap'), 'draw-column': drawKind('Column'),
  'draw-beam': drawKind('Beam'), 'draw-slab': drawKind('Slab'), 'draw-truss': drawKind('Truss'),
  'draw-free': inPlan(() => { clickId('#posFree'); clickId('#aPlace'); }), 'draw-grid': inPlan(() => { clickId('#posGrid'); clickId('#aPlace'); }),
  'pointer': inPlan(() => { if (tool || pick1) cancelTool(); clickId('#aSelect'); }),
  'select-all': selTool(() => clickId('#sAll')), 'select-kind': selTool(() => clickId('#sKind')), 'select-mark': selTool(() => clickId('#sMark')),
  'select-group': needGroup(selTool(() => clickId('#gSel'))), 'select-clear': inPlan(() => { sel = []; showSel(false); }),
  'copy': inPlan(() => startTool('Copy')), 'move': inPlan(() => startTool('Move')), 'delete': inPlan(deleteSel),
  'assign-mark': inPlan(() => clickId('#sChange')), 'assign-group': needGroup(inPlan(() => clickId('#gSet'))), 'edit-type': inPlan(() => clickId('#sEdit')),
  'grid-x': inPlan(() => startTool('GridX')), 'grid-y': inPlan(() => startTool('GridY')), 'grid-del': inPlan(() => startTool('GridDel')),
  'fill': inPlan(() => clickId('#fillAll')), 'clear-kind': inPlan(() => clickId('#clearKind')),
  'plan-new': inPlan(() => clickId('#pAdd')), 'plan-copy': inPlan(() => clickId('#pDup')), 'plan-delete': inPlan(() => clickId('#pDel')),
  'zoom-fit': inPlan(() => drawPlan(true)),
};
const modelCmd = c => () => { openView('vModel'); setTimeout(() => window.sdModelExec?.(c), 50); };
const SDB_CMDS = {
  'SDNEW': modelCmd('new'), 'SDMODEL': () => openView('vModel'),
  'SDFREE': () => openView('vFree'),   // v1.17.0 โหมดวาดแบบอิสระ – ชิ้นส่วนคอนกรีต
  'arch-auto': archAuto,   // v1.21.0 SDARCH สร้างโมเดลสถาปัตย์จากโครงสร้าง
  // v1.22.0 Workflow – Core ชุดเดียวกับปลั๊กอิน (API workflow)
  'arch-check': () => wf('check'), 'arch-fix': () => wf('fix'),
  'arch-to-struct': () => { if (!P.Plans.length || confirm('สร้างผังโครงสร้างใหม่ทั้งหมดจากแนวผนังสถาปัตย์? (ผังเดิมจะถูกแทนที่ – ชนิดชิ้นส่วนเดิมยังอยู่)')) wf('toStruct'); },
  'workflow-sheets': () => wf('sheets'),
  'workflow-all': () => { if (confirm('ทำครบชุดตามโหมดปัจจุบัน? (สถาปัตย์ → ตรวจ/แก้ผนัง → โครงสร้าง → ชุดแบบ) – ผังจะถูกสร้างใหม่')) wf('all'); },
  'arch-copy-floor': () => wf('copyFloor'), 'arch-rooms': () => wf('rooms'),
  'wf-mode-arch': () => wf('modeArch'), 'wf-mode-struct': () => wf('modeStruct'),
  'import-arch-sample': async () => { if (!confirm('โหลดตัวอย่างอาคารพักอาศัย 3 ชั้น (สถาปัตย์ล้วน) – ข้อมูลปัจจุบันจะถูกแทนที่?')) return; snapshot(); P = await api('sample', { name: 'apartment-arch' }); plan = 0; sel = []; refreshAll(); sideX('ขั้นตอน'); status('โหลดตัวอย่างสถาปัตย์ 3 ชั้น – กด 📚 ทำครบชุด หรือทำทีละขั้น'); },
  'SDETABS': () => clickId('#bEtabs'),
  'SDETABSDEMO': () => { const n = prompt('ตัวอย่าง ETABS (กฎหมายไทย): CR-APT5 = ห้องพัก 5 ชั้น เชียงราย / KK-WAREHOUSE = โกดัง ขอนแก่น / KK-OFFICE = สำนักงาน 2 ชั้น', 'CR-APT5'); if (!n) return; const s = $('#sEtEx'); s.value = n.trim().toUpperCase(); if (!s.value) return status('ไม่มีตัวอย่างชื่อ ' + n); s.dispatchEvent(new Event('change')); },
  'SDIMPORTLAYOUT': modelCmd('importlayout'), 'SDREADPLAN': modelCmd('readplan'),
  'SDCALC': () => openView('vRep'), 'SDREDESIGN': () => clickId('#bRedesign'), 'SDSTUDY': () => onlyPlugin('Study DWG Folder (SDSTUDY)'),
  'new-project': () => clickId('#bNew'), 'open': () => clickId('#bOpen'), 'save': () => clickId('#bSave'), 'save-as': () => clickId('#bSave'),
  'import-sample': () => clickId('#bSample'), 'import-warehouse': () => clickId('#bWh'),
  'send': () => clickId('#bDxf'),
  'export-html': async () => { status('กำลังสร้าง Preview HTML…'); const r = await api('build', { project: P }); const n = (P.Settings.ProjectName || 'project').replace(/[^\w฀-๿-]+/g, '_'); await saveFile(n + '_PREVIEW.html', `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(P.Settings.ProjectName)}</title><style>body{margin:0;background:#1e2329}svg{width:100vw;height:100vh}</style></head><body>${r.svg}</body></html>`, 'text/html'); },
  'sheet-preview': () => openView('vOut'), 'exit': () => status('ปิดแท็บเบราว์เซอร์เพื่อออก – งานถูกเก็บในเบราว์เซอร์นี้อัตโนมัติ'),
  'plan-view': () => openView('vPlan'), 'view-3d': () => openView('v3d'), 'view-new': () => plusMenu($('#sdbViews .plus')),
  'refresh': () => { refreshAll(); if (curView !== 'vPlan') openView(curView); }, 'sheets': () => sideX('ส่งออก'), 'etabs-report': () => openView('vRep'),
  'live': () => onlyPlugin('Live Update'), 'pick-base': () => onlyPlugin('Pick Base Point'), 'clear-cad': () => onlyPlugin('Delete StructDetailing Drawings'),
  'std-save': () => { try { localStorage.setItem('sdweb.std', JSON.stringify(P.Settings)); status('เก็บค่ามาตรฐานบริษัทแล้ว'); } catch (e) { status(e.message); } },
  'std-load': () => { let s = null; try { s = localStorage.getItem('sdweb.std'); } catch (e) {} if (!s) return status('ยังไม่เคยเก็บมาตรฐานบริษัท'); snapshot(); const pn = P.Settings.ProjectName; P.Settings = JSON.parse(s); P.Settings.ProjectName = pn; refreshAll(); status('โหลดมาตรฐานบริษัทแล้ว'); },
  'all-types': () => { P.DetailAllTypes = !P.DetailAllTypes; persist(); status(P.DetailAllTypes ? 'แบบขยายทุก Type' : 'แบบขยายเฉพาะ Type ที่วางในผัง'); },
  'bobo': boboClaude,
  // v1.23.0 🤖 Bobo AI – Core ชุดเดียวกับปลั๊กอิน (API bobo)
  'bobo-read': () => { sideX('Bobo AI'); boboRead(); }, 'bobo-run': () => { sideX('Bobo AI'); boboRunPlan(); },
  'bobo-new': () => { sideX('Bobo AI'); boboNew(); }, 'bobo-updates': () => { sideX('Bobo AI'); boboUpdates(); },
  'bobo-key': () => { sideX('Bobo AI'); boboKey(); }, 'bobo-doc': boboDoc,
  'help': () => alert('StructDetailing Web – หน้าต่างเหมือน SDB ในปลั๊กอิน AutoCAD\nFile ▸ Open/Save (.sdproj) • Import ▸ ตัวอย่าง / ETABS .e2k • Export ▸ Drawings (DXF)\nDraw ▸ วางฐานราก เสา คาน พื้น โครงถัก • Select/Assign ▸ เลือกแล้วเปลี่ยน Type\nแผงขวา: Type ของแต่ละชิ้นส่วน + คานต่อเนื่อง / จุดต่อ / ตั้งค่า / ส่งออก\n＋ View: Plan View ทุกผัง / 3-D View / Drawing Set Preview'),
  'about': () => alert(`StructDetailing ${VER.label}\n${WHATS_NEW}\nAutoCAD 2025 structural detailing (ACI 318 / AISC 360 / วสท.) – Web edition, same engine (C# Core)`),
};
function runCmd(c) {
  try {
    if (SDB_CMDS[c]) return SDB_CMDS[c]();
    if (c.startsWith('plan:')) return (PLAN_CMDS[c.slice(5)] || (() => status('ยังไม่รองรับ ' + c)))();
    if (c.startsWith('side:')) return sideX(c.slice(5));
    if (c.startsWith('bobo:')) { sideX('Bobo AI'); return boboScript(c.slice(5)); }   // v1.23.0 คำสั่งที่ Bobo AI เขียนเพิ่ม
    if (c.startsWith('sections:')) { const k = c.slice(9); const lab = Object.keys(SIDE_MEMBER).find(x => SIDE_MEMBER[x] === k); return lab ? sideX(lab) : sideX('จุดต่อ', k); }
    status('ยังไม่รองรับคำสั่ง ' + c);
  } catch (e) { status(e.message || String(e)); }
}
// ---- v1.22.0 Workflow (แผง "ขั้นตอน") – โหมด, ขั้นตอน ①–⑤ + สถานะ, ทำครบชุด, เครื่องมือ, รายงาน
let WF = { log: [], issues: [], steps: [], mode: 'ArchToStruct' };
async function wf(op) {
  try {
    if (op !== 'steps' && op !== 'check') snapshot();
    const r = await api('workflow', { project: P, op });
    if (r.project) { P = r.project; for (const [k] of ARCH_KINDS) delete panels[k]; persist(); if (!['check', 'modeArch', 'modeStruct', 'sheets'].includes(op)) { plan = Math.min(plan, P.Plans.length - 1); if (plan < 0) plan = 0; sel = []; refreshAll(); } }
    WF = { log: op === 'steps' ? WF.log : r.log, issues: r.issues, steps: r.steps, mode: r.mode };
    sideX('ขั้นตอน'); if (r.log?.length) status(r.log[0]);
  } catch (e) { alert('Workflow: ' + (e.message || e)); }
}
function wfSide(body) {
  const esc = t => String(t).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const ic = l => l === 'Error' ? '✖' : l === 'Warning' ? '⚠' : '•';
  body.innerHTML = `<div class="sc" style="padding:8px"><b>โหมดการสร้าง</b>
    <select id="wfMode" style="width:100%;margin:3px 0 8px"><option value="modeArch">สถาปัตย์ → โครงสร้าง</option><option value="modeStruct">โครงสร้าง → สถาปัตย์</option></select>
    <button class="pri" data-c="workflow-all" style="width:100%;margin-bottom:6px">📚 ทำครบชุดคำสั่งเดียว (Ctrl+F5)</button>
    <div id="wfSteps">${WF.steps.map(st => `<button data-c="${st.cmd}" class="wfStep${st.done ? ' done' : ''}" style="display:block;width:100%;text-align:left;margin:2px 0;padding:4px 6px;${st.done ? 'background:#dff5e1' : ''}">${st.done ? '✔' : '○'} ${st.no}. ${esc(st.title)}<br><small>&nbsp;&nbsp;&nbsp;&nbsp;${esc(st.note)}</small></button>`).join('')}</div>
    <div class="row" style="flex-wrap:wrap;gap:4px;margin:6px 0">${[['✔ ตรวจผนัง', 'arch-check'], ['🔧 แก้อัตโนมัติ', 'arch-fix'], ['⧉ คัดลอกชั้นขึ้น', 'arch-copy-floor'], ['▦ ห้องจากผนัง', 'arch-rooms'], ['ตัวอย่าง 3 ชั้น', 'import-arch-sample']].map(([t, c]) => `<button data-c="${c}">${t}</button>`).join('')}</div>
    <div id="wfLog" style="font-size:12px;white-space:pre-wrap">${esc(WF.log.join('\n'))}${WF.issues.length ? '\n\nรายการตรวจ:\n' + WF.issues.slice(0, 60).map(i => ic(i.level) + ' ' + esc(i.msg)).join('\n') : ''}</div></div>`;
  const m = body.querySelector('#wfMode'); m.value = WF.mode === 'StructToArch' ? 'modeStruct' : 'modeArch';
  m.onchange = () => wf(m.value);
  body.querySelector('.sc').onclick = e => { const c = e.target.closest('[data-c]'); if (c && c.dataset.c) runCmd(c.dataset.c); };
}

// ---- v1.21.0 สถาปัตย์ (SDARCH) – แผงเดียวกับปลั๊กอิน: ปุ่มสร้างจากโครงสร้าง + ชนิด/การวาง ทุกรายการ
const ARCH_KINDS = [['Arch.Floors', 'ชั้น'], ['Arch.Walls', 'ผนัง'], ['Arch.Doors', 'ประตู-หน้าต่าง (วาง)'], ['Arch.Rooms', 'ห้อง'], ['Arch.Fixtures', 'สุขภัณฑ์ (วาง)'],
  ['Arch.WallTypes', 'ชนิดผนัง'], ['Arch.Openings', 'ชนิดประตู-หน้าต่าง'], ['Arch.RoomTypes', 'ชนิดห้อง'], ['Arch.FixtureTypes', 'ชนิดสุขภัณฑ์'], ['Arch.Finishes', 'พื้น / ฝ้า']];
async function archAuto() {
  if (!P.Plans.length) return status('ยังไม่มีผังโครงสร้าง – สร้างผัง/Grid ก่อน');
  if (P.Arch?.Floors?.length && !confirm('สร้างโมเดลสถาปัตย์ใหม่จากผังโครงสร้าง? (ชั้น/ผนัง/ช่องเปิด/ห้อง/สุขภัณฑ์เดิมจะถูกแทนที่ – ชนิดที่ตั้งไว้ยังอยู่)')) return;
  snapshot(); const r = await api('archAuto', { project: P }); P.Arch = r.arch;
  for (const [k] of ARCH_KINDS) delete panels[k];
  persist(); sideX('สถาปัตย์'); status('สถาปัตย์: ' + r.summary + ' – Drawing Set Preview / ⬇ DXF จะมีแบบ A-xx');
}
function archSide(body, sub) {
  body.innerHTML = '<div class="xtra"><div></div><div class="sc" style="padding:0"></div></div>';
  const head = body.querySelector('.xtra>div'), sc = body.querySelector('.sc'), k = sub || body.dataset.ak || 'Arch.Floors';
  head.innerHTML = '<div class="row" style="padding:6px;flex-wrap:wrap;gap:4px"><button class="pri" data-c="arch-auto">🏠 สร้างโมเดลสถาปัตย์จากโครงสร้าง</button>'
    + ARCH_KINDS.map(([key, lab]) => `<button data-ak="${key}" class="${key === k ? 'on' : ''}">${lab}</button>`).join('') + '</div>';
  head.onclick = e => { const c = e.target.closest('[data-c]'); if (c) return runCmd(c.dataset.c); const b = e.target.closest('[data-ak]'); if (b) { body.dataset.ak = b.dataset.ak; delete panels[b.dataset.ak]; archSide(body, b.dataset.ak); } };
  const host = document.createElement('div'); host.style.height = '100%'; sc.append(host);
  delete panels[k]; memberPanel(host, k);
}
function boboClaude() {
  const n = k => (P[k] || []).length, plans = P.Plans.map(p => `- ${p.Name} (${p.Kind}) : ฐานราก/เสา ${p.Nodes.length} • คาน ${p.Beams.length} • พื้น ${p.Slabs.length}`).join('\n');
  const md = `# BOBO_TASK – ${P.Settings.ProjectName || 'StructDetailing'}\n\nStructDetailing v${S.version} (Web)\n\n## Types\nฐานรากแผ่ ${n('Footings')} • ฐานรากเข็ม ${n('PileCaps')} • เสา ${n('Columns')} • คาน ${n('Beams')} • คานต่อเนื่อง ${n('ContinuousBeams')} • พื้น ${n('Slabs')} • โครงถัก ${n('Trusses')} • จุดต่อ ${n('Connections')}\n\n## Plans\n${plans}\n\n## งานที่ต้องการให้ Bobo Claude ช่วย\n- (พิมพ์งานที่ต้องการ เช่น ตรวจ Type ที่ยังไม่ได้วาง, จัดกรอบแบบ, ส่งออก DXF)\n`;
  saveFile('BOBO_TASK.md', md, 'text/markdown');
  try { navigator.clipboard?.writeText('ช่วยจัดการแบบ StructDetailing ตามไฟล์ BOBO_TASK.md ที่แนบ'); } catch (e) {}
  status('สร้าง BOBO_TASK.md แล้ว – แนบไฟล์นี้ใน claude.ai แล้วพิมพ์งานที่ต้องการ');
}

// ---- v1.23.0 🤖 Bobo AI (แผง "Bobo AI") – อ่านแบบ → วิเคราะห์ → วางแผน → ทำตามแผน → ไม่มีคำสั่ง = เขียนคำสั่งใหม่ ขึ้นระบบทันที + แจ้งอัปเดต
let VER = { version: '', date: '', label: '' };
const WHATS_NEW = '🤖 Bobo AI ในโปรแกรม – อ่านแบบ (DXF/PDF/รูป) วิเคราะห์ วางแผนเขียนแบบด้วยคำสั่งที่มี ไม่มีคำสั่ง = เขียนคำสั่งใหม่ขึ้นระบบทันที + แจ้งอัปเดต (เมนู Bobo AI / Ctrl+B)';
const BOBO = { files: [], request: '', analysis: null, layout: null, steps: [], log: [], reading: '', useClaude: true,
  scripts: (() => { try { return JSON.parse(localStorage.getItem('sdweb.bobo.scripts') || '[]'); } catch (e) { return []; } })(),
  updates: (() => { try { return JSON.parse(localStorage.getItem('sdweb.bobo.updates') || '[]'); } catch (e) { return []; } })() };
const boboKeyGet = () => { try { return localStorage.getItem('sdweb.bobo.key') || ''; } catch (e) { return ''; } };
function boboSave() { try { localStorage.setItem('sdweb.bobo.scripts', JSON.stringify(BOBO.scripts)); localStorage.setItem('sdweb.bobo.updates', JSON.stringify(BOBO.updates.slice(0, 100))); } catch (e) {} }
function boboToast(text) {
  let t = $('#boboToast'); if (!t) { document.body.insertAdjacentHTML('beforeend', '<div id="boboToast" style="position:fixed;right:16px;bottom:34px;max-width:430px;background:#e8f5e9;border:1px solid #66bb6a;border-radius:6px;padding:10px 14px;font-weight:bold;box-shadow:0 2px 10px #0004;z-index:9999;display:none"></div>'); t = $('#boboToast'); }
  t.textContent = text; t.style.display = 'block'; clearTimeout(t._h); t._h = setTimeout(() => t.style.display = 'none', 8000);
}
function boboNotify(line) { BOBO.updates.unshift(line); boboSave(); BOBO.log.push(line); status(line); boboToast(line); }
function boboRender() { if (sideKind === 'x:Bobo AI') boboSide($('#sideBody')); }
function boboSide(body) {
  const icon = s => s.done ? '✔' : s.kind === 'Missing' ? '❗' : s.kind === 'Manual' ? '✋' : s.kind === 'Core' ? '⚙' : s.kind === 'Script' ? '🧩' : '▶';
  const an = BOBO.analysis, notes = [];
  if (BOBO.reading) notes.push('📖 ' + BOBO.reading);
  if (an?.kinds?.length) notes.push('ชนิดแบบที่พบ: ' + an.kinds.map(k => `${k.thai} (${k.evidence})`).join(', '));
  for (const n of (an?.notes || []).slice(0, 12)) notes.push('• ' + n);
  if (BOBO.log.length) notes.push('\n' + BOBO.log.slice(-40).join('\n'));
  body.innerHTML = `<div class="sc" style="padding:8px"><b>🤖 Bobo AI</b> <small>(${esc(VER.label)})</small>
    <div style="font-size:11px;color:#666">อ่านแบบ → วิเคราะห์ → วางแผนด้วยคำสั่งของโปรแกรม → ทำตามแผน • ไม่มีคำสั่ง = เขียนคำสั่งใหม่ ขึ้นระบบทันที</div>
    <div id="boboBanner" style="background:#e8f5e9;padding:4px;margin:4px 0;font-weight:bold;color:#1b5e20">${esc(BOBO.updates[0] || `StructDetailing ${VER.label} • คำสั่ง Bobo ${BOBO.scripts.length} รายการ`)}</div>
    <div style="margin-top:6px">คำขอ / บรรยายแบบ</div>
    <textarea id="boboReq" rows="3" style="width:100%" placeholder='เช่น "อ่านผังฐานราก แล้วเขียนแบบฐานราก + เสา" หรือ "กำแพงกันดินสูง 2 m ยาว 20 m"'>${esc(BOBO.request)}</textarea>
    <div class="row" style="flex-wrap:wrap;gap:4px;margin:4px 0">
      <button data-b="pick">📂 เลือกแบบ</button><button data-b="clear">✖ ล้าง</button>
      <button class="pri" data-b="plan">🔍 อ่านแบบ + วางแผน</button><button class="pri" data-b="run">▶ ทำตามแผน</button></div>
    <label style="font-size:11px"><input type="checkbox" id="boboClaude" ${BOBO.useClaude ? 'checked' : ''}> ใช้ Claude อ่าน PDF/รูป + ช่วยวางแผน (ต้องมี API key)</label>
    <div style="font-size:11px;color:#666">${BOBO.files.length ? 'แบบ: ' + BOBO.files.map(f => esc(f.name)).join(', ') : 'ยังไม่ได้เลือกแบบ (พิมพ์บรรยายแบบในคำขอแทนได้)'}</div>
    <input type="file" id="boboFile" multiple accept=".dxf,.pdf,.png,.jpg,.jpeg,.json,.txt,.md" hidden>
    <div style="font-weight:bold;margin-top:8px">แผนการสร้างแบบ (คลิกเพื่อทำทีละขั้น)</div>
    <div id="boboSteps">${BOBO.steps.map((s, i) => `<button data-st="${i}" title="${esc(s.cmd)}" style="display:block;width:100%;text-align:left;margin:1px 0;padding:3px 5px;${s.done ? 'background:#dff5e1' : s.kind === 'Missing' ? 'background:#fff3e0' : ''}">${icon(s)} ${s.no}. ${esc(s.title)}<br><small>&nbsp;&nbsp;&nbsp;${esc(s.why)}</small></button>`).join('')}</div>
    <div id="boboLog" style="font-size:11px;white-space:pre-wrap;margin-top:4px">${esc(notes.join('\n'))}</div>
    <div style="font-weight:bold;margin-top:10px">คำสั่ง Bobo ที่เขียนเพิ่ม</div>
    <div class="row" style="flex-wrap:wrap;gap:4px;margin:4px 0"><button data-b="new">🧩 เขียนคำสั่งใหม่</button><button data-b="import">📥 นำเข้า JSON</button><button data-b="updates">📋 ประวัติอัปเดต</button><button data-b="key">🔑 API key</button><button data-b="doc">📄 BOBO_AI.md</button></div>
    <input type="file" id="boboImp" accept=".json" hidden>
    <div id="boboCmds">${BOBO.scripts.map(c => `<button data-sc="${esc(c.Id)}" title="${esc(c.Description + '\n' + (c.History || []).join('\n'))}" style="display:block;width:100%;text-align:left;margin:1px 0">🧩 ${esc(c.Title)}  v${esc(c.Version)}  (${esc(c.Updated)})</button>`).join('')}</div></div>`;
  const q = s => body.querySelector(s);
  q('#boboReq').oninput = e => BOBO.request = e.target.value;
  q('#boboClaude').onchange = e => BOBO.useClaude = e.target.checked;
  q('#boboFile').onchange = async e => { for (const f of e.target.files) await boboAddFile(f); boboRender(); };
  q('#boboImp').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { await boboRegister(JSON.parse(await f.text()), 'นำเข้าคำสั่ง'); } catch (er) { alert(er.message); } };
  q('.sc').onclick = e => {
    const b = e.target.closest('[data-b]'), st = e.target.closest('[data-st]'), sc = e.target.closest('[data-sc]');
    if (st) return boboStep(BOBO.steps[+st.dataset.st], true).then(boboRender);
    if (sc) return boboScript(sc.dataset.sc);
    if (!b) return;
    ({ pick: () => q('#boboFile').click(), clear: () => { Object.assign(BOBO, { files: [], analysis: null, layout: null, steps: [], log: [], reading: '' }); boboRender(); },
       plan: boboPlan, run: boboRunPlan, new: boboNew, import: () => q('#boboImp').click(), updates: boboUpdates, key: boboKey, doc: boboDoc })[b.dataset.b]?.();
  };
}
async function boboAddFile(f) {
  const ext = f.name.toLowerCase().split('.').pop();
  if (['dxf', 'json', 'txt', 'md'].includes(ext)) BOBO.files.push({ name: f.name, text: await f.text() });
  else if (['pdf', 'png', 'jpg', 'jpeg'].includes(ext)) {
    const b64 = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(f); });
    BOBO.files.push({ name: f.name, b64, media: ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : 'image/jpeg' });
  } else BOBO.log.push('⚠ ' + f.name + ': เว็บอ่านได้ DXF / PDF / รูป / JSON (DWG ใช้ปลั๊กอิน AutoCAD)');
}
async function boboRead() { if (!BOBO.files.length && !BOBO.request.trim()) return $('#boboFile')?.click(); boboPlan(); }
const boboFilesArg = () => BOBO.files.map(f => f.text != null ? { name: f.name, text: f.text } : { name: f.name });
async function boboPlan() {
  status('🤖 Bobo AI กำลังอ่านแบบ…'); BOBO.log = []; BOBO.reading = '';
  try {
    const r = await api('bobo', { project: P, op: 'plan', files: boboFilesArg(), request: BOBO.request, scripts: BOBO.scripts });
    BOBO.analysis = r.analysis; BOBO.layout = r.analysis.layout; BOBO.steps = r.plan.steps; BOBO.log.push('📝 ' + r.plan.summary);
    const key = boboKeyGet(), bins = BOBO.files.filter(f => f.b64);
    if (BOBO.useClaude && key && (bins.length || BOBO.steps.some(s => s.kind === 'Missing' || s.kind === 'Manual'))) {
      status('🤖 Bobo AI กำลังให้ Claude อ่านแบบ…');
      const { body } = await api('bobo', { project: P, op: 'claudeRequest', files: boboFilesArg(), request: BOBO.request, scripts: BOBO.scripts, binaries: bins.map(f => ({ name: f.name, media: f.media, b64: f.b64 })) });
      const res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }, body: JSON.stringify(body) });
      const txt = await res.text(); if (!res.ok) throw new Error('Claude API ' + res.status + ': ' + txt.slice(0, 300));
      const a = await api('bobo', { project: P, op: 'claudeParse', text: txt });
      BOBO.reading = a.reading; if (a.layout) BOBO.layout = a.layout;
      if (a.steps.length) { BOBO.steps = a.steps; if (BOBO.layout && !BOBO.steps.some(s => s.cmd === 'bobo-apply-layout')) BOBO.steps.unshift({ cmd: 'bobo-apply-layout', title: 'สร้างผังจากผลอ่านแบบ (Claude)', why: 'กริด/เสา/คาน/พื้นที่ Claude อ่านได้', kind: 'Core', done: false }); BOBO.steps.forEach((s, i) => s.no = i + 1); }
      for (const nc of a.newCommands) await boboRegister(nc, 'Claude เขียนคำสั่งใหม่จากแบบ');
      for (const d of a.devTasks) BOBO.log.push('🛠 งาน C#: ' + d);
      BOBO.log.push('🤖 Claude อ่านแบบแล้ว');
    } else if (bins.length) BOBO.log.push(key ? 'ℹ ปิดการใช้ Claude อยู่' : 'ℹ PDF/รูป: ใส่ Claude API key (🔑) เพื่อให้ Bobo อ่านภาพแบบ หรือพิมพ์บรรยายแบบในคำขอ');
    status('🤖 Bobo AI: ' + r.plan.summary);
  } catch (e) { BOBO.log.push('✖ ' + (e.message || e)); status('Bobo AI: ' + (e.message || e)); }
  boboRender();
}
const boboCore = c => ['bobo-apply-layout', 'arch-check', 'arch-fix', 'arch-to-struct', 'arch-auto', 'workflow-sheets', 'workflow-all', 'arch-rooms', 'arch-copy-floor'].includes(c);
async function boboApplyProject(r) { if (r.project) { P = r.project; for (const [k] of ARCH_KINDS) delete panels[k]; plan = Math.min(plan, Math.max(0, P.Plans.length - 1)); sel = []; persist(); refreshAll(); } }
async function boboStep(s, single) {
  try {
    if (s.kind === 'Missing') { const id = await boboDraft(s.gap); s.cmd = 'bobo:' + id; s.kind = 'Script'; s.title = '🧩 ' + s.title.replace('❗ ยังไม่มีคำสั่ง: ', 'คำสั่งใหม่: '); }
    if (s.kind === 'Manual') return status('✋ ' + s.why);
    if (s.cmd === 'bobo-apply-layout') {
      if (!BOBO.layout) return BOBO.log.push('✖ ยังไม่มีผลอ่านแบบ (กริด)');
      if (P.Plans.length && single && !confirm('สร้างผังใหม่จากผลอ่านแบบ? (ผังเดิมจะถูกแทนที่ – ชนิดชิ้นส่วนเดิมยังอยู่)')) return;
      snapshot(); const r = await api('bobo', { project: P, op: 'step', cmd: s.cmd, layout: BOBO.layout }); BOBO.log.push(...r.log); await boboApplyProject(r);
    } else if (s.cmd.startsWith('bobo:')) await boboScript(s.cmd.slice(5), false);
    else if (boboCore(s.cmd)) { snapshot(); const r = await api('bobo', { project: P, op: 'step', cmd: s.cmd }); BOBO.log.push(...r.log); await boboApplyProject(r); }
    else runCmd(s.cmd);
    s.done = true;
  } catch (e) { BOBO.log.push(`✖ ขั้น ${s.no} ${s.cmd}: ${e.message || e}`); }
}
async function boboRunPlan() {
  if (!BOBO.steps.length) return status('Bobo AI: ยังไม่มีแผน – กด 🔍 อ่านแบบ + วางแผน');
  for (const s of BOBO.steps) {
    if (s.done || s.kind === 'Manual') continue;
    if (s.kind === 'Command' && (s.cmd.startsWith('sections:') || s.cmd.startsWith('SD') || s.cmd === 'send' || s.cmd === 'sheet-preview')) continue;
    await boboStep(s, false);
  }
  const left = BOBO.steps.filter(s => !s.done).length;
  BOBO.log.push(left ? `⏸ เหลือ ${left} ขั้นที่ต้องตรวจ/กดเอง (แก้ชนิด, Preview, ส่งออก DXF)` : '✔ ทำครบทุกขั้น');
  sideX('Bobo AI');
}
async function boboScript(id, render = true) {
  try {
    const r = await api('bobo', { project: P, op: 'script', id, scripts: BOBO.scripts });
    BOBO.log.push(...r.log); if (r.changed) { snapshot(); await boboApplyProject(r); }
    for (const c of r.ui) runCmd(c);
    status(r.log[0] || '');
  } catch (e) { BOBO.log.push('✖ ' + (e.message || e)); }
  if (render) sideX('Bobo AI');
}
function boboPublish(script, line) { const i = BOBO.scripts.findIndex(x => x.Id === script.Id); if (i >= 0) BOBO.scripts[i] = script; else BOBO.scripts.push(script); boboNotify(line); }
async function boboDraft(code) {
  const r = await api('bobo', { project: P, op: 'draft', code, request: BOBO.request, scripts: BOBO.scripts });
  boboPublish(r.script, r.line);
  try { localStorage.setItem('sdweb.bobo.devtask.' + r.script.Id, r.devTask); } catch (e) {}
  BOBO.log.push('🛠 งานพัฒนา C# (ถ้าคำสั่งชั่วคราวไม่พอ): ดาวน์โหลดจาก 📋 ประวัติอัปเดต');
  return r.script.Id;
}
async function boboRegister(script, what) { const r = await api('bobo', { project: P, op: 'register', script, what, scripts: BOBO.scripts }); boboPublish(r.script, r.line); boboRender(); }
async function boboNew() {
  const codes = ['RETAIN กำแพงกันดิน', 'TANK ถังเก็บน้ำ / บ่อ', 'POOL สระว่ายน้ำ', 'RAMP ทางลาด', 'CANOPY กันสาด', 'PT พื้นอัดแรง', '(ว่าง) อื่น ๆ ตามคำขอ'];
  const pick = prompt('🧩 เขียนคำสั่ง Bobo ใหม่ – พิมพ์รหัสชนิดงาน:\n' + codes.join('\n'), 'RETAIN'); if (pick == null) return;
  const code = pick.trim().split(' ')[0].toUpperCase();
  if (!code && !BOBO.request.trim()) return alert('พิมพ์คำขอในช่อง "คำขอ" ก่อน');
  const id = await boboDraft(code); boboRender();
  if (confirm(`เขียนคำสั่ง bobo:${id} แล้ว (ใช้ได้ทันที) – ทดลองรันเลยไหม?`)) boboScript(id);
}
function boboUpdates() {
  const txt = `# Bobo AI – คำสั่งที่เขียนเพิ่ม + ประวัติอัปเดต\nStructDetailing ${VER.label}\n\n## คำสั่ง (${BOBO.scripts.length})\n` + BOBO.scripts.map(s => `- ${s.Title} v${s.Version} (สร้าง ${s.Created}, อัปเดต ${s.Updated})\n` + (s.History || []).map(h => '  - ' + h).join('\n')).join('\n')
    + '\n\n## ประวัติอัปเดต\n' + BOBO.updates.map(u => '- ' + u).join('\n') + '\n\n## JSON\n```json\n' + JSON.stringify(BOBO.scripts, null, 2) + '\n```\n';
  saveFile('BOBO_UPDATES.md', txt, 'text/markdown');
}
function boboKey() {
  const cur = boboKeyGet(); const v = prompt('🔑 Claude API key (เก็บในเบราว์เซอร์นี้เท่านั้น ไม่อยู่ในไฟล์โครงการ) – ว่าง = ลบ', cur ? cur.slice(0, 8) + '…(ตั้งไว้แล้ว)' : '');
  if (v == null || v.includes('(ตั้งไว้แล้ว)')) return;
  try { localStorage.setItem('sdweb.bobo.key', v.trim()); } catch (e) {}
  status(v.trim() ? 'บันทึก Claude API key แล้ว – Bobo อ่าน PDF/รูปแบบได้' : 'ลบ API key แล้ว');
}
async function boboDoc() { const r = await api('bobo', { op: 'knowledge' }); saveFile('BOBO_AI.md', r.md, 'text/markdown'); }
// ---- menu bar / toolbars
function itemHtml(it) {
  if (it.Text === '-') return '<div class="sep"></div>';
  return `<div data-c="${esc(it.Cmd)}"><span>${esc(it.Text)}</span><i>${it.Sub ? '▸' : esc(it.Key)}</i>${it.Sub ? `<div class="sdbDrop">${it.Sub.map(itemHtml).join('')}</div>` : ''}</div>`;
}
function buildShell() {
  const m = $('#sdbMenu');
  m.innerHTML = L.menus.map(t => `<div><span>${esc(t.Title)}</span><div class="sdbDrop">${t.Items.map(itemHtml).join('')}</div></div>`).join('');
  const close = () => $$('#sdbMenu>div').forEach(d => d.classList.remove('open'));
  m.onclick = e => {
    const top = e.target.closest('#sdbMenu>div>span'); if (top) { const d = top.parentElement, was = d.classList.contains('open'); close(); if (!was) d.classList.add('open'); return; }
    const it = e.target.closest('[data-c]'); if (!it || !it.dataset.c) return; close(); runCmd(it.dataset.c);
  };
  m.onmouseover = e => { const top = e.target.closest('#sdbMenu>div'); if (top && $('#sdbMenu>div.open') && !top.classList.contains('open')) { close(); top.classList.add('open'); } };
  addEventListener('pointerdown', e => { if (!e.target.closest('#sdbMenu')) close(); if (!e.target.closest('#plusMenu,.plus')) $('#plusMenu').classList.remove('on'); });
  const bands = {}; for (const t of L.toolbar) (bands[t.Band] ??= []).push(t);
  $('#sdbTool').innerHTML = Object.values(bands).map(b => `<div>${b.reduce((h, t) => {
    if (t.Glyph === '|') return h + '</span><span class="bar">';
    return h + `<button class="${t.Wide ? 'wide' : ''}" data-c="${esc(t.Cmd)}" title="${esc(t.Tip)}" ${t.Cmd === 'send' ? 'style="color:#228b22"' : ''}>${esc(t.Glyph)}</button>`;
  }, '<span class="bar">')}</span></div>`).join('');
  $('#sdbTool').onclick = e => { const b = e.target.closest('[data-c]'); if (b) runCmd(b.dataset.c); };
  $('#sdbExpDisp').innerHTML = L.display.map(d => `<button class="db" data-c="${esc(d.Cmd)}">${esc(d.Text)}</button>`).join('');
  $('#sdbExpDisp').onclick = e => { const b = e.target.closest('[data-c]'); if (b) runCmd(b.dataset.c); };
  $('#sdbExpTabs').onclick = e => { const b = e.target.closest('[data-e]'); if (!b) return; $$('#sdbExpTabs button').forEach(x => x.classList.toggle('on', x === b)); $('#sdbExpModel').hidden = b.dataset.e !== 'm'; $('#sdbExpDisp').hidden = b.dataset.e !== 'd'; };
  $('#sdbExpModel').onclick = e => { const d = e.target.closest('[data-c],[data-plan],[data-et]'); if (!d) return;
    if (d.dataset.plan) { plan = +d.dataset.plan; sel = []; loadPlanList(); loadPlanFields(); openView('vPlan'); drawPlan(true); sdbRefresh(); }
    else if (d.dataset.et) editType(d.dataset.et, d.dataset.mk);
    else runCmd(d.dataset.c); };
  $('#sdbViews').onclick = e => { const x = e.target.closest('.x'); const b = e.target.closest('button'); if (!b) return;
    if (b.classList.contains('plus')) return plusMenu(b);
    if (x) return closeView(b.dataset.v); openView(b.dataset.v); };
  $('#plusMenu').onclick = e => { const d = e.target.closest('[data-v]'); if (!d) return; $('#plusMenu').classList.remove('on'); if (d.dataset.p) { plan = +d.dataset.p; sel = []; loadPlanList(); loadPlanFields(); drawPlan(true); } openView(d.dataset.v); };
  $('#sdbStat').insertAdjacentHTML('beforeend', L.status.map(s => `<span class="bx">${esc(s)}</span>`).join('') + '<select title="หน่วยแสดงผล (ค่าป้อนใช้ mm / ksc ตามช่องกรอก)"><option>kgf, cm, C</option><option>kgf, mm, C</option><option>tonf, m, C</option><option>kN, m, C</option><option>N, mm, C</option></select>');
  const keys = {}; const walk = xs => xs.forEach(i => { if (i.Sub) walk(i.Sub); else if (i.Key && !keys[i.Key]) keys[i.Key] = i.Cmd; }); L.menus.forEach(t => walk(t.Items));
  addEventListener('keydown', e => {
    if (e.target.matches('input,select,textarea') || !(e.ctrlKey || e.metaKey)) return;
    const k = 'Ctrl+' + (e.shiftKey ? 'Shift+' : '') + e.key.toUpperCase();
    if (['Ctrl+O', 'Ctrl+S', 'Ctrl+Shift+S', 'Ctrl+F5', 'Ctrl+B'].includes(k) || (k === 'Ctrl+A' && curView === 'vPlan')) { e.preventDefault(); runCmd(keys[k]); }   // v1.22.0 Ctrl+F5 = ทำครบชุด
  });
  for (const id of CENTER) { const v = $('#' + id); if (v) $('#sdbHost').append(v); }
  for (const id of ['vSet', 'vConn']) { const v = $('#' + id); if (v) $('#sdbPark').append(v); }
  bind3d(); renderViews(); sdbRefresh();
}
// ---- view tabs (Plan View – … / 3-D View / …) + ＋ View
function renderViews() {
  $('#sdbViews').innerHTML = openViews.map(v => `<button data-v="${v}" class="${v === curView ? 'on' : ''}">${esc(VTITLE[v]())}${v === 'vPlan' ? '' : '<span class="x" title="ปิดหน้าต่าง">✕</span>'}</button>`).join('')
    + '<button class="plus" title="เพิ่มหน้าต่างมุมมอง (Plan View / 3-D View / Drawing Set) แบบ ETABS">＋ View</button>';
}
function openView(v) { if (!CENTER.includes(v)) return; if (!openViews.includes(v)) openViews.push(v); curView = v; renderViews(); showView(v); }
function closeView(v) { const i = openViews.indexOf(v); if (i > 0) openViews.splice(i, 1); if (curView === v) openView(openViews[Math.max(0, i - 1)]); else renderViews(); }
function plusMenu(b) {
  const r = b.getBoundingClientRect(), m = $('#plusMenu');
  m.innerHTML = P.Plans.map((p, i) => `<div data-v="vPlan" data-p="${i}">Plan View – ${esc(p.Name)}</div>`).join('') + '<div data-v="v3d">3-D View</div><div data-v="vOut">Drawing Set Preview</div><div data-v="vRep">ETABS Design Report</div><div data-v="vModel">Model (SDMODEL)</div><div data-v="vFree">วาดแบบอิสระ (SDFREE)</div>';
  m.style.left = r.left + 'px'; m.style.top = r.bottom + 'px'; m.classList.toggle('on');
}
// ---- side panel strip (same order as the plugin): member Types, คานต่อเนื่อง, จุดต่อ, ตั้งค่า, ส่งออก
function parkSide() { for (const id of ['#setForm', '#connKinds', '#connBody', '#outSide']) { const el = $(id); if (el && el.closest('#side')) $('#sdbPark').append(el); } }
function sideX(label, sub) {
  if (SIDE_MEMBER[label] && label !== 'คานต่อเนื่อง') { openView('vPlan'); return openSide(SIDE_MEMBER[label], null, true); }
  openView('vPlan'); parkSide(); sideKind = 'x:' + label;
  $$('#sideTabs button').forEach(b => b.classList.toggle('on', b.dataset.x === label));
  const body = $('#sideBody'); body.dataset.k = 'x:' + label + (sub || '');
  if (label === 'คานต่อเนื่อง') { delete panels.ContinuousBeams; memberPanel(body, 'ContinuousBeams'); return; }
  if (label === 'สถาปัตย์') return archSide(body, sub);   // v1.21.0 SDARCH
  if (label === 'Bobo AI') return boboSide(body);   // v1.23.0
  if (label === 'ขั้นตอน') { if (!WF.steps.length) { WF.steps = [{ no: 0, title: 'กำลังโหลดสถานะ…', note: '', cmd: '', done: false }]; setTimeout(() => wf('steps')); } return wfSide(body); }   // v1.22.0
  body.innerHTML = '<div class="xtra"><div></div><div class="sc"></div></div>';
  const head = body.querySelector('.xtra>div'), sc = body.querySelector('.sc');
  if (label === 'ตั้งค่า') { head.innerHTML = '<h3 style="margin:6px 8px">Model Settings / Drafting Standard</h3>'; sc.append($('#setForm')); renderForm($('#setForm'), P.Settings, S.settings, async () => { persist(); storyList = await api('stories', { project: P }); }); }
  else if (label === 'จุดต่อ') {
    head.append($('#connKinds')); sc.style.padding = '0'; sc.append($('#connBody'));
    const k = sub || $('#connBody').dataset.k || 'Connections';
    $$('#connKinds button').forEach(x => x.classList.toggle('on', x.dataset.k === k));
    for (const q of ['Connections', 'Stairs', 'Walls', 'ContinuousBeams']) delete panels[q];
    $('#connBody').innerHTML = ''; $('#connBody').dataset.k = k; memberPanel($('#connBody'), k);
  }
  else if (label === 'ส่งออก') { head.innerHTML = '<div class="row" style="padding:6px"><button class="pri" data-c="send">⬇ ส่งออก DXF (Drawings → AutoCAD)</button><button data-c="sheet-preview">👁 Drawing Set Preview</button></div>'; head.onclick = e => { const b = e.target.closest('[data-c]'); if (b) runCmd(b.dataset.c); }; sc.append($('#outSide')); buildOut(); }
}
// ---- Model Explorer (Model tab)
let sdbT = null; function sdbRefreshSoon() { clearTimeout(sdbT); sdbT = setTimeout(sdbRefresh, 250); }
function sdbRefresh() {
  if (!L || !P) return;
  $('#sdbName').textContent = 'StructDetailing – ' + (P.Settings.ProjectName || 'Model'); $('#sdbVer').textContent = ' ' + VER.label;
  const g = (h, k, c, pre) => { const xs = P[k] || []; return `<details><summary data-c="${c}">${h} (${xs.length})</summary>${xs.map(t => `<div class="it" data-et="${k}" data-mk="${esc(t.Mark)}" title="ดับเบิลคลิกในผัง / คลิกที่นี่ = แก้หน้าตัด">${esc(t.Mark)} <small class="mut">${esc(t.Description || '')}</small></div>`).join('')}</details>`; };
  $('#sdbExpModel').innerHTML = `<h4>Model Explorer</h4><details open><summary>Model – ${esc(P.Settings.ProjectName || '')}</summary>
    <div class="it" data-c="side:ตั้งค่า">Project Information / Settings</div>
    <details open><summary>Properties</summary>${g('Footing Sections', 'Footings', 'sections:Footings')}${g('Pile Cap Sections', 'PileCaps', 'sections:PileCaps')}${g('Column Sections', 'Columns', 'sections:Columns')}${g('Beam Sections', 'Beams', 'sections:Beams')}${g('Continuous Beam Sections', 'ContinuousBeams', 'side:คานต่อเนื่อง')}${g('Slab Sections', 'Slabs', 'sections:Slabs')}${g('Truss Sections', 'Trusses', 'sections:Trusses')}${g('Steel Connections', 'Connections', 'sections:Connections')}${g('Stair Sections', 'Stairs', 'sections:Stairs')}${g('Wall / Core Sections', 'Walls', 'sections:Walls')}</details>
    <details open><summary data-c="plan-view">Structure Layout – Plans (${P.Plans.length})</summary>${P.Plans.map((p, i) => `<div class="it ${i === plan ? 'on' : ''}" data-plan="${i}">${esc(p.Name)}</div>`).join('')}</details>
    <div class="it" data-c="sheets">Drawing Sheets / Title Block</div><div class="it" data-c="side:ส่งออก">Drawing Set (Output)</div></details>`;
  $('#sdbStatPlan').textContent = Cur() ? Cur().Name : '';
  renderViews();
}
// ---- 3-D View of the detailing project (Core ProjectModel + ModelView, same as the plugin's Project3DView)
const V3 = { mode: '3-D', yaw: -60, pitch: 32, zoom: 1 };
async function draw3d() {
  const cv = $('#v3dCv'); if (!cv || curView !== 'v3d') return;
  try {
    const r = await api('project3d', { project: P, mode: V3.mode, yaw: V3.yaw, pitch: V3.pitch, zoom: V3.zoom, w: Math.max(400, cv.clientWidth), h: Math.max(300, cv.clientHeight) });
    cv.innerHTML = r.svg; const s = cv.querySelector('svg'); s?.removeAttribute('width'); s?.removeAttribute('height');
    $('#v3dMode').innerHTML = r.modes.map(m => `<option ${m === V3.mode ? 'selected' : ''}>${esc(m)}</option>`).join('');
    $('#v3dTitle').textContent = (V3.mode === '3-D' ? '3-D View' : V3.mode) + `  –  ${r.plans} ผัง`;
  } catch (e) { status('3-D View: ' + (e.message || e)); }
}
function bind3d() {
  $('#v3dMode').onchange = () => { V3.mode = $('#v3dMode').value; draw3d(); };
  $('#v3dBar').onclick = e => { const y = e.target.closest('[data-y]')?.dataset.y; if (!y) return;
    if (y === '3d') Object.assign(V3, { mode: '3-D', yaw: -60, pitch: 32, zoom: 1 }); if (y === 'xy') Object.assign(V3, { mode: '3-D', yaw: 0, pitch: 90 });
    if (y === 'xz') Object.assign(V3, { mode: '3-D', yaw: 0, pitch: 0 }); if (y === 'yz') Object.assign(V3, { mode: '3-D', yaw: -90, pitch: 0 });
    if (y === 'l') V3.yaw -= 15; if (y === 'r') V3.yaw += 15; if (y === 'fit') V3.zoom = 1; draw3d(); };
  const cv = $('#v3dCv'); let d = null, t = null;
  cv.addEventListener('pointerdown', e => { d = { x: e.clientX, y: e.clientY, yaw: V3.yaw, pitch: V3.pitch }; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', e => { if (!d || V3.mode !== '3-D') return; V3.yaw = d.yaw + (e.clientX - d.x) * 0.4; V3.pitch = Math.max(-89, Math.min(90, d.pitch + (e.clientY - d.y) * 0.3)); clearTimeout(t); t = setTimeout(draw3d, 40); });
  cv.addEventListener('pointerup', () => { d = null; });
  cv.addEventListener('wheel', e => { e.preventDefault(); V3.zoom *= e.deltaY > 0 ? 1 / 1.15 : 1.15; clearTimeout(t); t = setTimeout(draw3d, 40); }, { passive: false });
  new ResizeObserver(() => { clearTimeout(t); t = setTimeout(draw3d, 120); }).observe(cv);
}

// ------------------------------------------------------------------ start
(async () => {
  try {
    $('#bootMsg').textContent = 'เริ่มเครื่องคำนวณ';
    await initBackend();
    window.sdApi = api; window.sdStatus = status; window.sdSave = (n, t, m) => saveFile(n, t, m);
    S = await api('schema');
    VER = await api('versionInfo');   // v1.23.0 เวอร์ชัน + วันที่อัปเดต
    $('#ver').textContent = VER.label;
    document.body.insertAdjacentHTML('beforeend', `<datalist id="dlSteel">${S.steel.flatMap(f => f.sizes).map(s => `<option value="${esc(s)}">`).join('')}</datalist>`);
    let saved = null; try { saved = localStorage.getItem('sdweb.project'); } catch (e) {}
    P = saved ? JSON.parse(saved) : await api('sample', { name: 'warehouse' });
    storyList = await api('stories', { project: P });
    L = await api('sdbLayout');   // v1.15.0 same SDB window as the plugin
    bindTop(); bindTools(); bindCanvas(); bindOut(); buildSide(); buildShell();
    refreshAll();
    $('#boot').remove();
    status(saved ? 'เปิดงานล่าสุดจากเบราว์เซอร์นี้' : 'โหลดตัวอย่างโกดัง — แก้ไขได้ทันที');
    try { if (localStorage.getItem('sdweb.seenVersion') !== VER.version) { localStorage.setItem('sdweb.seenVersion', VER.version); boboToast(`🆕 อัปเดตเป็น ${VER.label}: ${WHATS_NEW}`); } } catch (e) {}
  } catch (e) { $('#bootMsg').textContent = 'เริ่มไม่ได้: ' + e.message; console.error(e); }
})();
}


// ====================================================================== v1.12.0 Model tab (ETABS-style 2D/3D modeller, Core ModelSession)
{
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const M = { view: null, e2k: '', story: '', grid: '', yaw: -60, pitch: 32, zoom: 1, deformed: false, case: 'DEAD', ratios: false, sel: [], mode: 'select', clicks: [], act: 0, views: ['plan', '3d'], r: null, undo: [], redo: [], menus: null, lib: null, tpl: null, truss: null, locked: false };
const msg = t => { $('#mMsg').textContent = t; window.sdStatus && window.sdStatus(t); };
const api = (m, a) => window.sdApi(m, a);
let busy = false;
async function call(op = '', extra = {}, push = true) {
  if (busy) return; busy = true;
  try {
    const cv = $('#mP1 .cv'); const w = Math.max(400, cv.clientWidth || 760), h = Math.max(300, cv.clientHeight || 560); M.W = w; M.H = h;
    const args = { e2k: M.e2k, story: M.story, grid: M.grid, yaw: M.yaw, pitch: M.pitch, zoom: M.zoom, deformed: M.deformed, case: M.case, ratios: M.ratios, sel: M.sel, view: M.view || undefined, op, allStories: $('#mStories').value !== 'One Story', w, h, ...extra };
    if (!M.e2k && !extra.template) { busy = false; return; }
    const before = M.e2k;
    const r = await api('model', args);
    if (push && op && before && r.e2k !== before) { M.undo.push(before); M.redo = []; if (M.undo.length > 40) M.undo.shift(); }
    M.e2k = r.e2k; M.r = r; if (!r.stories.some(s => s.n === M.story)) M.story = r.stories.at(-1)?.n || '';
    if (!r.grids.some(g => g.n === M.grid)) M.grid = r.grids[0]?.n || '';
    if (op === 'delete') M.sel = [];
    paint(); explorer(); if (r.msg) msg(r.msg); else msg(r.counts);
    if (r.tables) table(r.tables);
    try { localStorage.setItem('sdweb.model', M.e2k); } catch (e) {}
    $('#mStart').style.display = 'none';
  } catch (e) { msg('ผิดพลาด: ' + (e.message || e)); }
  busy = false;
}
function paint() {
  const r = M.r; if (!r) return;
  ['#mP1', '#mP2'].forEach((id, i) => {
    const v = M.views[i], pane = $(id);
    pane.querySelector('.vk').value = v;
    const vs = pane.querySelector('.vs');
    vs.innerHTML = v === 'plan' ? r.stories.slice(1).reverse().map(s => `<option ${s.n === M.story ? 'selected' : ''}>${esc(s.n)}</option>`).join('') : v === 'elev' ? r.grids.map(g => `<option ${g.n === M.grid ? 'selected' : ''}>${esc(g.n)}</option>`).join('') : '';
    vs.style.display = v === '3d' ? 'none' : '';
    pane.querySelector('.tt').textContent = v === 'plan' ? r.planTitle : v === 'elev' ? r.elevTitle : '3-D View' + (M.deformed ? ` – Deformed (${M.case})` : '') + (M.ratios ? ' – Design Ratios' : '');
    pane.querySelector('.cv').innerHTML = v === 'plan' ? r.plan : v === 'elev' ? r.elev : r.v3d;
    pane.querySelectorAll('[data-tag]').forEach(el => { if (M.sel.includes(el.dataset.tag)) { el.setAttribute('stroke', '#ff9800'); el.setAttribute('stroke-dasharray', '6 3'); el.setAttribute('stroke-width', '3'); } });
    pane.classList.toggle('act', i === M.act);
  });
  $('#mT1').textContent = M.views[M.act] === 'plan' ? r.planTitle : M.views[M.act] === 'elev' ? r.elevTitle : '3-D View';
}
function explorer() {
  const r = M.r; if (!r) return;
  $('#mExp').innerHTML = `<b>Model Explorer</b><details open><summary>Model – ${esc(r.name)}</summary>
    <details open><summary>Structure Layout</summary><details open><summary>Stories</summary>${r.stories.slice().reverse().map(s => `<div class="it" data-st="${esc(s.n)}">${esc(s.n)} (${s.z} m)</div>`).join('')}</details>
    <details><summary>Grids</summary>${r.grids.map(g => `<div class="it" data-g="${esc(g.n)}">${g.x ? 'X' : 'Y'} ${esc(g.n)} = ${g.c} m</div>`).join('')}</details></details>
    <details><summary>Properties – Frame Sections</summary>${r.sections.map(s => `<div class="it">${esc(s)}</div>`).join('')}</details>
    <details open><summary>Structural Objects</summary><div class="it">${esc(r.counts)}</div></details>
    <details open><summary>Loads</summary>${['DEAD', 'SDL', 'LIVE', 'WX', 'WY', 'WUP', 'EX', 'EY'].map(c => `<div class="it" data-case="${c}">${c}</div>`).join('')}</details></details>
    <p class="mut" style="margin-top:8px">Selected: ${M.sel.length}</p>`;
}
// ---------------------------------------------------------------- menus / toolbars
function menuHtml(items) {
  return items.map(i => i.sep ? '<div class="sep"></div>' : `<div class="${i.sub || i.ok ? '' : 'dis'}" data-c="${esc(i.c)}" data-t="${esc(i.t)}"><span>${esc(i.t)}</span><i>${i.sub ? '▸' : esc(i.k)}</i>${i.sub ? `<div class="mDrop">${menuHtml(i.sub)}</div>` : ''}</div>`).join('');
}
let STEPS = null, openStep = -1;
const VIEW_ITEMS = {"items": [{"tab": "General", "group": "Objects Present in View", "key": "Joints", "text": "Joint Objects", "def": true, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "JointsInvisible", "text": "Invisible", "def": true, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "Columns", "text": "Columns", "def": true, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "Beams", "text": "Beams", "def": true, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "Braces", "text": "Braces", "def": true, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "NullFrames", "text": "All Null Frames", "def": true, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "Floors", "text": "Floors", "def": true, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "Walls", "text": "Walls", "def": true, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "Openings", "text": "Openings", "def": true, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "NullShells", "text": "All Null Shells", "def": true, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "WallStacks", "text": "Wall Stacks", "def": true, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "Links", "text": "Links", "def": true, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "Tendon", "text": "Tendon", "def": true, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "DesignStrips", "text": "Design Strips", "def": true, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "LineGauge", "text": "Line Gauge", "def": false, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "AreaGauge", "text": "Area Gauge", "def": false, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "SlabRebar", "text": "Slab Rebar", "def": true, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "SupportLines", "text": "Support Lines", "def": false, "col": 0}, {"tab": "General", "group": "Objects Present in View", "key": "SlabPanels", "text": "Slab Panels", "def": true, "col": 0}, {"tab": "General", "group": "Special Effects", "key": "Shrink", "text": "Object Shrink", "def": false, "col": 1}, {"tab": "General", "group": "Special Effects", "key": "Fill", "text": "Object Fill", "def": true, "col": 1}, {"tab": "General", "group": "Special Effects", "key": "Edge", "text": "Object Edge", "def": true, "col": 1}, {"tab": "General", "group": "Special Effects", "key": "ExtrudeFrames", "text": "Extrude Frames", "def": false, "col": 1}, {"tab": "General", "group": "Special Effects", "key": "ExtrudeShells", "text": "Extrude Shells", "def": false, "col": 1}, {"tab": "General", "group": "Other Special Items", "key": "Restraints", "text": "Joint Restraints and Springs", "def": true, "col": 1}, {"tab": "General", "group": "Other Special Items", "key": "Diaphragm", "text": "Diaphragm Extent", "def": false, "col": 1}, {"tab": "General", "group": "Other Special Items", "key": "Connections", "text": "Connections", "def": false, "col": 1}, {"tab": "General", "group": "Other Special Items", "key": "StoryLabels", "text": "Story Labels", "def": true, "col": 1}, {"tab": "General", "group": "Other Special Items", "key": "Dimensions", "text": "Dimension Lines", "def": true, "col": 1}, {"tab": "General", "group": "Other Special Items", "key": "ArchLayers", "text": "Architectural Plan Layers", "def": true, "col": 1}, {"tab": "General", "group": "Other Special Items", "key": "Horizon", "text": "Horizon", "def": false, "col": 1}, {"tab": "General", "group": "Other Special Items", "key": "ShellMesh", "text": "Shell Analysis Mesh", "def": false, "col": 1}, {"tab": "General", "group": "Other Special Items", "key": "SlabRibs", "text": "Slab Internal Ribs", "def": false, "col": 1}, {"tab": "General", "group": "Other Special Items", "key": "IsolatedFootings", "text": "Isolated Column Footings", "def": false, "col": 1}, {"tab": "General", "group": "Other Special Items", "key": "SoilJoints", "text": "Soil Profile for Joints", "def": false, "col": 1}, {"tab": "General", "group": "Other Special Items", "key": "SoilAreas", "text": "Soil Profile for Areas", "def": false, "col": 1}, {"tab": "General", "group": "Other Special Items", "key": "ShellUserMesh", "text": "Shell User Mesh", "def": false, "col": 1}, {"tab": "General", "group": "Layers to Show for Tendons/Strips/Slab Rebars/Support Lines", "key": "LayerA", "text": "Layer A", "def": true, "col": 2}, {"tab": "General", "group": "Layers to Show for Tendons/Strips/Slab Rebars/Support Lines", "key": "LayerB", "text": "Layer B", "def": true, "col": 2}, {"tab": "General", "group": "Layers to Show for Tendons/Strips/Slab Rebars/Support Lines", "key": "LayerOther", "text": "Layer Other", "def": false, "col": 2}, {"tab": "Object Assignments", "group": "Joint Assignments", "key": "JointLabels", "text": "Labels", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Joint Assignments", "key": "JointUniqueNames", "text": "Unique Names", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Joint Assignments", "key": "JointSprings", "text": "Point Springs", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Joint Assignments", "key": "JointPanelZones", "text": "Panel Zones", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Joint Assignments", "key": "JointMass", "text": "Additional Mass", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Joint Assignments", "key": "JointFloorMesh", "text": "Floor Mesh Option", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Shell Assignments", "key": "ShellLabels", "text": "Labels", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Shell Assignments", "key": "ShellUniqueNames", "text": "Unique Names", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Shell Assignments", "key": "ShellSections", "text": "Sections", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Shell Assignments", "key": "ShellModifiers", "text": "Stiffness Modifiers", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Shell Assignments", "key": "ShellLocalAxes", "text": "Local Axes", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Shell Assignments", "key": "ShellSprings", "text": "Area Springs", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Shell Assignments", "key": "ShellMass", "text": "Additional Mass", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Shell Assignments", "key": "ShellMeshOptions", "text": "Mesh Options", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Shell Assignments", "key": "ShellAutoEdge", "text": "Auto Edge Constraints", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Shell Assignments", "key": "ShellLoadSets", "text": "Uniform Load Sets", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Shell Assignments", "key": "ShellMaterial", "text": "Material Overwrite", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Shell Assignments", "key": "ShellHinges", "text": "Wall Hinges", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Shell Assignments", "key": "ShellThickness", "text": "Thickness Overwrites", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Shell Assignments", "key": "ShellInsertion", "text": "Insertion Point", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Shell Assignments", "key": "ShellEdgeReleases", "text": "Edge Releases", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Shell Assignments", "key": "ShellRebarRatio", "text": "Rebar Ratio Overwrite", "def": false, "col": 0}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameLabels", "text": "Labels", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameUniqueNames", "text": "Unique Names", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameSections", "text": "Sections", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameModifiers", "text": "Property Modifiers", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameReleases", "text": "End Releases", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameSlabLineReleases", "text": "Slab Line Releases", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FramePartialFixity", "text": "Partial Fixity", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameEndOffsets", "text": "End Length Offsets", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameInsertion", "text": "Insertion Point", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameLocalAxes", "text": "Local Axes", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameStations", "text": "Output Stations", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameTCLimits", "text": "T/C Limits", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameHinges", "text": "Nonlinear Hinges", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameHingeOverwrites", "text": "Hinge Overwrites", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameLineSprings", "text": "Line Springs", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameMass", "text": "Additional Mass", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameMeshOptions", "text": "Mesh Options", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameFloorMesh", "text": "Floor Mesh Option", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameMomentConn", "text": "Moment Connections", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameColumnSplices", "text": "Column Splices", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameNonprismatic", "text": "Nonprismatic Parameters", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameMaterial", "text": "Material Overwrite", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "FrameRebarRatio", "text": "Rebar Ratio Overwrite", "def": false, "col": 1}, {"tab": "Object Assignments", "group": "Frame Assignments", "key": "GroupNames", "text": "Group Name", "def": false, "col": 1}, {"tab": "Other Assignments", "group": "Pier Assignments", "key": "PierLabels", "text": "Labels", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Pier Assignments", "key": "PierLocalAxes", "text": "Local Axes", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Link Assignments", "key": "LinkNames", "text": "Unique Names", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Link Assignments", "key": "LinkProps", "text": "Properties", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Link Assignments", "key": "LinkLocalAxes", "text": "Local Axes", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Tendon Objects", "key": "TendonNames", "text": "Unique Names", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Tendon Objects", "key": "TendonProps", "text": "Properties", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Tendon Objects", "key": "TendonStrands", "text": "Number of Strands", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Tendon Objects", "key": "TendonSystem", "text": "Tendon System", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Tendon Objects", "key": "TendonCtrlPts", "text": "Vertical Profile Control Points", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Tendon Objects", "key": "TendonProfile", "text": "Vertical Profile Values", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Tendon Objects", "key": "TendonLength", "text": "Total Length", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Tendon Objects", "key": "TendonJacking", "text": "Jacking Force", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Tendon Objects", "key": "TendonElong", "text": "Elongation", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Support Line Objects", "key": "SupportLabels", "text": "Labels", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Support Line Objects", "key": "SupportNames", "text": "Unique Names", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Slab Panel Objects", "key": "PanelLabels", "text": "Labels", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Slab Panel Objects", "key": "PanelNames", "text": "Unique Names", "def": false, "col": 0}, {"tab": "Other Assignments", "group": "Spandrel Assignments", "key": "SpandrelLabels", "text": "Labels", "def": false, "col": 1}, {"tab": "Other Assignments", "group": "Spandrel Assignments", "key": "SpandrelLocalAxes", "text": "LocalAxes", "def": false, "col": 1}, {"tab": "Other Assignments", "group": "Design Strip Objects", "key": "StripLabels", "text": "Labels", "def": false, "col": 1}, {"tab": "Other Assignments", "group": "Design Strip Objects", "key": "StripNames", "text": "Unique Names", "def": false, "col": 1}, {"tab": "Other Assignments", "group": "Design Strip Objects", "key": "StripWidth", "text": "Show Width", "def": false, "col": 1}, {"tab": "Other Assignments", "group": "Design Strip Objects", "key": "StripStations", "text": "Show Stations", "def": false, "col": 1}, {"tab": "Other Assignments", "group": "Slab Rebar Objects", "key": "RebarLabel", "text": "Label", "def": false, "col": 1}, {"tab": "Other Assignments", "group": "Slab Rebar Objects", "key": "RebarProps", "text": "Properties", "def": false, "col": 1}, {"tab": "Other Assignments", "group": "Slab Rebar Objects", "key": "RebarOffsets", "text": "Show Each Rebar with Offsets", "def": false, "col": 1}, {"tab": "Other Assignments", "group": "Slab Rebar Objects", "key": "RebarSpacing", "text": "Show Spacing and Offset", "def": false, "col": 1}, {"tab": "Other Assignments", "group": "Quad Strain Gauge", "key": "QuadProp", "text": "Property", "def": false, "col": 1}, {"tab": "Other Assignments", "group": "Quad Strain Gauge", "key": "QuadNames", "text": "Unique Names", "def": false, "col": 1}, {"tab": "Other Assignments", "group": "Quad Strain Gauge", "key": "QuadLocalAxes", "text": "Local Axes", "def": false, "col": 1}, {"tab": "Other Assignments", "group": "Line Strain Gauge", "key": "LineGaugeProp", "text": "Property", "def": false, "col": 1}, {"tab": "Other Assignments", "group": "Line Strain Gauge", "key": "LineGaugeNames", "text": "Unique Names", "def": false, "col": 1}, {"tab": "Other Assignments", "group": "Line Strain Gauge", "key": "LineGaugeLocalAxes", "text": "Local Axes", "def": false, "col": 1}, {"tab": "Display (StructDetailing)", "group": "Grids", "key": "GridLines", "text": "Grid Lines + Bubbles (Ctrl+D)", "def": true, "col": 0}, {"tab": "Display (StructDetailing)", "group": "Load Assigns", "key": "ShellLoads", "text": "Shell Uniform Loads (kg/m²)", "def": false, "col": 0}, {"tab": "Display (StructDetailing)", "group": "Load Assigns", "key": "FrameLoads", "text": "Frame Distributed Loads (kg/m)", "def": false, "col": 0}, {"tab": "Display (StructDetailing)", "group": "Load Assigns", "key": "JointLoads", "text": "Joint Loads (kgf)", "def": false, "col": 0}, {"tab": "Display (StructDetailing)", "group": "Design / Use", "key": "RatioValues", "text": "Design Ratio Values", "def": false, "col": 1}, {"tab": "Display (StructDetailing)", "group": "Design / Use", "key": "ShellUse", "text": "Occupancy (Use)", "def": false, "col": 1}, {"tab": "Display (StructDetailing)", "group": "Design / Use", "key": "JointRestraintText", "text": "Restraint Codes", "def": false, "col": 1}], "colors": ["Objects", "Section Properties", "Material Properties", "Spring Properties", "Groups", "Frame Design Type", "Black and White Printer Colors", "Color Printer Colors", "Stories", "Design Ratios"]};   // = Core ViewOptions.Items (ETABS Set View Options)
const STEPS_FALLBACK = [{"icon":"📁","title":"1 Model","thai":"ไฟล์/โมเดล","cmds":[{"i":"🗋","t":"New Model","c":"new","tip":"Ctrl+N – Model Initialization → Quick Templates"},{"i":"📂","t":"Open","c":"open","tip":"Ctrl+O – .e2k"},{"i":"💾","t":"Save","c":"save","tip":"Ctrl+S"},{"i":"💾","t":"Save As","c":"saveas","tip":""},{"i":"🇹🇭","t":"Thai Examples","c":"examples","tip":""},{"i":"📐","t":"อ่านแบบ","c":"readplan","tip":"DXF/DWG หรือ SD_LAYOUT.json (Bobo อ่าน PDF/รูป) → กริด เสา คาน พื้น → โมเดล"},{"i":"📥","t":"นำเข้าผลอ่านแบบ","c":"importlayout","tip":"SD_LAYOUT.json (Bobo อ่าน PDF/รูป) หรือ .e2k → โมเดล"},{"i":"ℹ","t":"Project Info","c":"projectinfo","tip":"จังหวัด การใช้อาคาร แผ่นดินไหว f'c fy ฐานราก"},{"i":"📷","t":"Capture","c":"capture","tip":""}]},{"icon":"#","title":"2 Grid/Story","thai":"กริด/ชั้น","cmds":[{"i":"☰","t":"Stories & Grids","c":"stories","tip":"Edit Stories and Grid Systems"},{"i":"#","t":"Draw Grid","c":"drawgrid","tip":""},{"i":"📏","t":"Measure","c":"measure","tip":""},{"i":"▭","t":"Plan View","c":"viewplan","tip":""},{"i":"▯","t":"Elevation","c":"viewelev","tip":""},{"i":"⬚","t":"3-D View","c":"view3d","tip":""},{"i":"⇑","t":"Story Up","c":"storyup","tip":""},{"i":"⇓","t":"Story Down","c":"storydown","tip":""},{"i":"⚙","t":"View Options","c":"displayopt","tip":"Set View Options (Ctrl+W) – เหมือน ETABS"},{"i":"⛶","t":"Full View","c":"zoomfull","tip":"F3"},{"i":"⊕","t":"Zoom In","c":"zoomin","tip":"Shift+F2"},{"i":"⊖","t":"Zoom Out","c":"zoomout","tip":"Shift+F3"},{"i":"✋","t":"Pan","c":"pan","tip":"F10"},{"i":"⟲","t":"Rotate 3D","c":"rotate3d","tip":""}]},{"icon":"🧱","title":"3 Properties","thai":"วัสดุ/หน้าตัด","cmds":[{"i":"🧪","t":"Materials","c":"materials","tip":""},{"i":"▮","t":"Frame Sections","c":"framesec","tip":""},{"i":"▬","t":"Slab/Wall Sections","c":"slabsec","tip":""},{"i":"⦿","t":"Rebar Sizes","c":"rebars","tip":""},{"i":"◇","t":"Diaphragms","c":"diaphragms","tip":""},{"i":"⚖","t":"Mass Source","c":"mass","tip":""}]},{"icon":"✏","title":"4 Draw","thai":"วาด/สร้างชิ้นส่วน","cmds":[{"i":"↖","t":"Select","c":"select","tip":"Esc"},{"i":"▪","t":"Columns","c":"quickcol","tip":"Quick Draw Columns – คลิกจุดตัด/ลากกรอบ"},{"i":"╤","t":"Beams","c":"quickbeam","tip":"Quick Draw Beams – คลิกใกล้กริด/ลากกรอบ"},{"i":"┆","t":"Secondary","c":"quicksecondary","tip":"Quick Draw Secondary Beams"},{"i":"╱","t":"Frame","c":"drawframe","tip":"Draw Beam/Column/Brace – คลิกต่อเนื่อง"},{"i":"╳","t":"Brace","c":"quickbrace","tip":"Quick Draw Braces"},{"i":"△","t":"Roof Truss","c":"drawtruss","tip":"Truss Wizard 10 แบบ – วาดใน Plan / Elevation / 3-D, Snap แบบ ETABS, ล็อกความยาว L"},{"i":"▦","t":"Floor","c":"quickfloor","tip":"Quick Draw Floor – คลิกใน bay"},{"i":"▭","t":"Rect Floor","c":"drawrect","tip":""},{"i":"▮","t":"Wall","c":"drawwall","tip":""},{"i":"▯","t":"Quick Wall","c":"quickwall","tip":""},{"i":"•","t":"Joint","c":"drawjoint","tip":""}]},{"icon":"🛠","title":"5 Edit","thai":"แก้ไข","cmds":[{"i":"↶","t":"Undo","c":"undo","tip":"Ctrl+Z"},{"i":"↷","t":"Redo","c":"redo","tip":"Ctrl+Y"},{"i":"✖","t":"Delete","c":"delete","tip":"Del"},{"i":"⧉","t":"Replicate","c":"replicate","tip":"Ctrl+R"},{"i":"✥","t":"Move","c":"move","tip":"Ctrl+M"},{"i":"✂","t":"Divide","c":"divide","tip":""},{"i":"◐","t":"Releases","c":"releases","tip":""},{"i":"🔢","t":"Relabel","c":"relabel","tip":""},{"i":"📋","t":"Copy Assigns","c":"copyassign","tip":""},{"i":"📌","t":"Paste Assigns","c":"pasteassign","tip":""}]},{"icon":"☑","title":"6 Select","thai":"เลือก","cmds":[{"i":"▣","t":"All","c":"selall","tip":"Ctrl+A"},{"i":"◫","t":"By Type","c":"selkind","tip":""},{"i":"▤","t":"By Section","c":"selsec","tip":""},{"i":"☰","t":"By Story","c":"selstory","tip":""},{"i":"🏷","t":"By Label","c":"sellabel","tip":""},{"i":"⇄","t":"Invert","c":"invsel","tip":"Ctrl+K"},{"i":"↺","t":"Previous","c":"prevsel","tip":"Ctrl+J"},{"i":"✕","t":"Clear","c":"clearsel","tip":"Ctrl+Q"}]},{"icon":"🎯","title":"7 Assign","thai":"กำหนดค่า","cmds":[{"i":"▮","t":"Frame Section","c":"assignsec","tip":""},{"i":"⟳","t":"Local Axes","c":"rotate","tip":""},{"i":"▬","t":"Slab Section","c":"assignslab","tip":""},{"i":"◻","t":"Opening","c":"opening","tip":""},{"i":"👥","t":"Group","c":"assigngroup","tip":""},{"i":"⚓","t":"Restraints","c":"restraint","tip":""}]},{"icon":"⬇","title":"8 Loads","thai":"น้ำหนักบรรทุก","cmds":[{"i":"☰","t":"Load Patterns","c":"patterns","tip":""},{"i":"Σ","t":"Combinations","c":"combos","tip":"กฎกระทรวง 2566 U1…"},{"i":"▦","t":"Shell Load","c":"shellload","tip":"kg/m²"},{"i":"╤","t":"Frame Load","c":"frameload","tip":"kg/m"},{"i":"•","t":"Joint Load","c":"jointload","tip":"kgf"},{"i":"👁","t":"Show Loads","c":"showloads","tip":""},{"i":"☰","t":"Load Cases","c":"cases","tip":""}]},{"icon":"▶","title":"9 Analyze","thai":"วิเคราะห์","cmds":[{"i":"✓","t":"Check Model","c":"check","tip":""},{"i":"▶","t":"Run Analysis","c":"run","tip":"F5"},{"i":"〰","t":"Deformed","c":"deformed","tip":"F6"},{"i":"▭","t":"Undeformed","c":"undeformed","tip":"F4"},{"i":"Σ","t":"Tables","c":"tables","tip":"Ctrl+T"},{"i":"📈","t":"Story Response","c":"storyresp","tip":""},{"i":"🔒","t":"Lock/Unlock","c":"lock","tip":""}]},{"icon":"✔","title":"10 Design","thai":"ออกแบบ","cmds":[{"i":"S","t":"Steel Design","c":"designsteel","tip":"AISC 360-22"},{"i":"C","t":"Concrete Design","c":"designconc","tip":"ACI 318-19 / วสท."},{"i":"🎨","t":"Ratios","c":"ratios","tip":""},{"i":"✓","t":"Verify Passed","c":"verify","tip":""},{"i":"⚙","t":"Preferences","c":"prefs","tip":""}]},{"icon":"📐","title":"11 Detailing","thai":"แบบ/รายงาน","cmds":[{"i":"⇨","t":"Detailing → Drawings","c":"detail","tip":"ออกแบบ + เขียนแบบ"},{"i":"🗎","t":"Calc Report PDF","c":"report","tip":"รายการคำนวณ"},{"i":"📝","t":"Design Summary","c":"summary","tip":""},{"i":"📄","t":".e2k Text","c":"showe2k","tip":""},{"i":"🏢","t":"Run in ETABS","c":"runetabs","tip":"ETABS API"}]}];
const WEB_CMDS = new Set(['snap','snaponly','about','assignsec','check','clearsel','close','deformed','delete','designconc','designsteel','detail','displayopt','drawframe','drawrect','drawtruss','examples','exit','forces','gridvis','help','invsel','lock','new','open','pan','quickbeam','quickcol','quickfloor','quicksecondary','ratios','readplan','importlayout','reactions','recent','redo','refresh','relabel','replicate','report','rot','rotate3d','run','save','saveas','selall','select','shellload','showe2k','storydown','storyup','summary','tables','toproject','undeformed','undo','verify','view3d','viewelev','viewplan','zoomfull','zoomin','zoomout']);   // commands the web side carries out (the rest work in AutoCAD SDMODEL)
function bindModel() {
  if (M.menus) return;
  api('modelMenus', {}).then(menus => {
    M.menus = menus;
    $('#mMenu').innerHTML = menus.map(m => `<div><span>${esc(m.title)}</span><div class="mDrop">${menuHtml(m.items)}</div></div>`).join('');
    $('#mMenu').onclick = e => { const d = e.target.closest('[data-c]'); if (!d || d.querySelector('.mDrop')) return; e.stopPropagation(); exec(d.dataset.c || '', d.dataset.t); };
  });
  // v1.12.0 step tabs: click = open that step's commands in a fold-out panel over the views, click again / ✕ / Esc = hide
  api('modelSteps', {}).then(st => { STEPS = st; steps(); }).catch(() => { STEPS = STEPS_FALLBACK; steps(); });   // older engine build without modelSteps
  $('#mTool').onclick = e => { const t = e.target.closest('[data-s]'); if (!t) return; const i = +t.dataset.s; openStep = openStep === i ? -1 : i; steps(); };
  $('#mFly').onclick = e => { if (e.target.closest('[data-x]')) { openStep = -1; steps(); return; } const b = e.target.closest('[data-c]'); if (!b) return; exec(b.dataset.c); if (!$('#mPin').checked) { openStep = -1; steps(); } };
  $('#mStart').onclick = e => { const b = e.target.closest('[data-c]'); if (b) exec(b.dataset.c); };
  $('#mExp').onclick = e => { const it = e.target.closest('.it'); if (!it) return; if (it.dataset.st) { M.story = it.dataset.st; M.views[M.act] = 'plan'; call(); } else if (it.dataset.g) { M.grid = it.dataset.g; M.views[M.act] = 'elev'; call(); } else if (it.dataset.case) { M.case = it.dataset.case; M.deformed = true; call(); } };
  ['#mP1', '#mP2'].forEach((id, i) => {
    const pane = $(id), cv = pane.querySelector('.cv');
    pane.querySelector('.vk').onchange = e => { M.views[i] = e.target.value; M.act = i; paint(); };
    pane.querySelector('.vs').onchange = e => { if (M.views[i] === 'plan') M.story = e.target.value; else M.grid = e.target.value; call(); };
    let down = null;
    cv.onpointerdown = e => { if (openStep >= 0 && !$('#mPin')?.checked) { openStep = -1; steps(); } M.act = i; paint(); down = { x: e.clientX, y: e.clientY, b: e.button, p: svgPt(cv, e) }; try { cv.setPointerCapture(e.pointerId); } catch (x) {} e.preventDefault(); };
    cv.oncontextmenu = e => e.preventDefault();
    cv.onpointermove = e => {
      const p = svgPt(cv, e), mp = M.views[i] === 'plan' ? toModel(p) : null;
      $('#mXY').textContent = mp ? `X ${mp.x.toFixed(3)}  Y ${mp.y.toFixed(3)} (m)` : '';
      if (!down && DRAW2.has(M.mode)) liveSnap(i, p);   // v1.16.0 snap + ระยะขณะวาด
      if (down && M.views[i] === '3d' && (down.b === 2 || (down.b === 0 && M.mode === 'select' && e.shiftKey))) { M.yaw += (e.clientX - down.x) * 0.5; M.pitch = Math.max(-89, Math.min(89, M.pitch + (e.clientY - down.y) * 0.4)); down.x = e.clientX; down.y = e.clientY; down.rot = true; }
    };
    cv.onpointerup = e => { const d = down; down = null; if (!d) return; if (d.rot) { call('', {}, false); return; } click(i, d, svgPt(cv, e), e); };
    cv.onwheel = e => { if (M.views[i] !== '3d') return; e.preventDefault(); M.zoom *= e.deltaY < 0 ? 1.15 : 1 / 1.15; call('', {}, false); };
  });
  addEventListener('keydown', e => {
    if (!$('#vModel').classList.contains('on') || e.target.closest('input,select,textarea')) return;
    const k = (e.shiftKey ? 'Shift+' : '') + (e.ctrlKey ? 'Ctrl+' : '') + (e.key.length === 1 ? e.key.toUpperCase() : e.key);
    if (e.key === 'Escape') { M.mode = 'select'; M.clicks = []; openStep = -1; steps(); tool(); $$('#vModel svg.ov').forEach(o => o.innerHTML = ''); return; }
    const find = items => { for (const it of items) { if (it.sub) { const f = find(it.sub); if (f) return f; } else if (it.k === k && it.c) return it; } return null; };
    for (const m of M.menus || []) { const f = find(m.items); if (f) { e.preventDefault(); exec(f.c, f.t); return; } }
  });
  let saved = null; try { saved = localStorage.getItem('sdweb.model'); } catch (e) {}
  if (saved) $('#mRecent').innerHTML = `<button data-c="recent"><b>โมเดลล่าสุดในเบราว์เซอร์นี้</b><small>${esc((saved.match(/\$ File .*|TITLE.*$/m) || [''])[0]).slice(0, 80)}</small></button>`;
  api('trussLibrary', {}).then(l => M.lib = l);
}
function svgPt(cv, e) { const svg = cv.querySelector('svg'); if (!svg) return { x: 0, y: 0 }; const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; const q = pt.matrixTransform(svg.getScreenCTM().inverse()); return { x: q.x, y: q.y }; }
// ---------------------------------------------------------------- v1.16.0 Snap แบบ ETABS + ระยะขณะวาด + ล็อกความยาว (Core DrawSnap ↔ api modelSnap – เหมือนปลั๊กอิน)
const SNAP = { opts: { Points: true, EndsMid: true, Intersections: true, Perpendicular: true, Lines: true, FineGrid: false, step: 0.25 }, lock: 0, ortho: false, last: null };
const DRAW2 = new Set(['drawframe', 'drawrect', 'drawtruss', 'drawwall']);
const SNAP_ITEMS = [['Points', 'Points and Grid Intersections'], ['EndsMid', 'Line Ends and Midpoints'], ['Intersections', 'Intersections'], ['Perpendicular', 'Perpendicular Projections'], ['Lines', 'Lines and Edges'], ['FineGrid', 'Fine Grid']];
function toElev(p) { const f = M.r?.eframe; return f ? { x: f.u0 + (p.x - f.ox) / f.sc, y: f.z1 - (p.y - f.oy) / f.sc } : null; }
function toScreen(v, q) { if (v === 'plan') { const f = M.r?.frame; return f && { x: f.ox + (q.x - f.x0) * f.sc, y: f.oy + (f.y1 - q.y) * f.sc }; } if (v === 'elev') { const f = M.r?.eframe; return f && { x: f.ox + (q.x - f.u0) * f.sc, y: f.oy + (f.z1 - q.y) * f.sc }; } return q.sx != null ? { x: q.sx, y: q.sy } : null; }
async function snapAt(i, p) {
  const v = M.views[i], prev = M.clicks.at(-1), from = prev && prev.view === v && v !== '3d' ? { x: prev.x, y: prev.y } : undefined;
  if (v === '3d') { const r = await api('modelSnap', { e2k: M.e2k, view: '3d', x: p.x, y: p.y, w: M.W, h: M.H, yaw: M.yaw, pitch: M.pitch, zoom: M.zoom, tolPx: 16 }); return r.ok ? { view: v, x: r.x, y: r.y, z: r.z, mx: r.x, my: r.y, mz: r.z, sx: p.x, sy: p.y, kind: r.kind } : null; }
  const q = v === 'plan' ? toModel(p) : toElev(p); if (!q) return null;
  const f = v === 'plan' ? M.r.frame : M.r.eframe, tol = 12 / f.sc;
  const r = await api('modelSnap', { e2k: M.e2k, view: v, story: M.story, grid: M.grid, x: q.x, y: q.y, tol, opts: SNAP.opts, from, lock: from ? SNAP.lock : 0, ortho: SNAP.ortho });
  return { view: v, x: r.x, y: r.y, kind: r.kind, dim: r.dim || '', mx: v === 'plan' ? r.x : r.mx, my: v === 'plan' ? r.y : r.my, mz: v === 'elev' ? r.mz : undefined };
}
let snapBusy = false, snapNext = null;
async function liveSnap(i, p) {
  if (snapBusy) { snapNext = [i, p]; return; } snapBusy = true;
  try { const h = await snapAt(i, p); SNAP.last = h; overlay(i, h); } catch (e) {}
  snapBusy = false; if (snapNext) { const n = snapNext; snapNext = null; liveSnap(...n); }
}
function overlay(i, h) {
  const cv = $(['#mP1', '#mP2'][i] + ' .cv'), base = cv.querySelector('svg:not(.ov)'); if (!base) return;
  let ov = cv.querySelector('svg.ov'); if (!ov) { ov = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); ov.setAttribute('class', 'ov'); ov.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none'; cv.append(ov); }
  ov.setAttribute('viewBox', base.getAttribute('viewBox') || `0 0 ${M.W} ${M.H}`);
  if (!h) { ov.innerHTML = ''; return; }
  const v = M.views[i], s = toScreen(v, h); if (!s) { ov.innerHTML = ''; return; }
  const prev = M.clicks.at(-1), ps = prev && prev.view === v ? toScreen(v, prev) : null;
  let g = '';
  if (ps) {
    g += `<line x1="${ps.x}" y1="${ps.y}" x2="${s.x}" y2="${s.y}" stroke="#e53935" stroke-width="1.6" stroke-dasharray="6 4"/>`;
    const L = v === '3d' ? Math.hypot(h.x - prev.x, h.y - prev.y, (h.z ?? 0) - (prev.z ?? 0)) : Math.hypot(h.x - prev.x, h.y - prev.y);
    const t = h.dim || `L = ${L.toFixed(3)} m`;
    g += `<rect x="${(ps.x + s.x) / 2 + 6}" y="${(ps.y + s.y) / 2 - 18}" width="${t.length * 6.3 + 8}" height="18" fill="#fffde7" stroke="#e53935" rx="3"/><text x="${(ps.x + s.x) / 2 + 10}" y="${(ps.y + s.y) / 2 - 5}" font-size="11.5" fill="#b71c1c" font-family="Segoe UI,Tahoma">${esc(t)}</text>`;
    $('#mDrawDim') && ($('#mDrawDim').textContent = t);
  }
  g += `<rect x="${s.x - 6}" y="${s.y - 6}" width="12" height="12" fill="none" stroke="#00a152" stroke-width="2"/>`;
  if (h.kind) g += `<text x="${s.x + 10}" y="${s.y + 18}" font-size="11" fill="#00701a" font-family="Segoe UI,Tahoma">${esc(h.kind)}</text>`;
  ov.innerHTML = g;
}
function drawBox() {
  let b = $('#mDrawBox');
  if (!DRAW2.has(M.mode)) { b?.remove(); return; }
  if (!b) {
    b = document.createElement('div'); b.id = 'mDrawBox';
    b.style.cssText = 'position:absolute;right:12px;top:96px;z-index:15;background:#fff;border:1px solid #2f7de1;border-radius:6px;padding:6px 8px;font-size:12px;box-shadow:0 4px 12px rgba(0,0,0,.2);width:250px;color:#111';
    b.innerHTML = `<b style="color:#123c78">Properties of Object</b><div style="margin:4px 0"><button id="mSnapBtn" style="min-height:24px;padding:1px 8px">🧲 Snap Options…</button></div>
      <label style="display:flex;gap:6px;align-items:center">ความยาว L (m) <input id="mLockL" type="number" step="0.01" min="0" style="width:80px;min-height:22px" placeholder="อิสระ"> <input type="checkbox" id="mLockOn" style="width:auto;min-height:0"> 🔒</label>
      <label><input type="checkbox" id="mOrtho" style="width:auto;min-height:0"> มุมทีละ 15° (Ortho)</label>
      <div id="mDrawDim" style="margin-top:4px;color:#b71c1c;min-height:16px"></div><small class="mut">Snap เขียว = จุดที่จะวาด • ชนิด Snap แสดงข้างจุด • Esc = จบ</small>`;
    $('#vModel').append(b);
    const upd = () => { SNAP.lock = $('#mLockOn').checked ? (+$('#mLockL').value || 0) : 0; SNAP.ortho = $('#mOrtho').checked; };
    $('#mLockL').oninput = () => { if (+$('#mLockL').value > 0) $('#mLockOn').checked = true; upd(); };
    $('#mLockOn').onchange = upd; $('#mOrtho').onchange = upd; $('#mSnapBtn').onclick = snapDialog;
  }
}
function snapDialog() {
  const o = SNAP.opts;
  dlg(`<h3 style="margin:0">Snap Options</h3><fieldset><legend>Snap To</legend>${SNAP_ITEMS.map(([k, t]) => `<label style="display:block"><input type="checkbox" data-sn="${k}" ${o[k] ? 'checked' : ''} style="width:auto;min-height:0"> ${t}</label>`).join('')}
    <div class="r"><span>Fine Grid Spacing (m)</span><input id="snStep" value="${o.step}"></div></fieldset><small class="mut">ลำดับเหมือน ETABS: จุด/จุดตัดกริด → ปลาย/กึ่งกลางเส้น → จุดตัด → ตั้งฉาก → บนเส้น → Fine Grid</small>`,
    () => { $$('#mDlgBox [data-sn]').forEach(x => o[x.dataset.sn] = x.checked); o.step = +$('#snStep').value || 0.25; msg('Snap: ' + SNAP_ITEMS.filter(([k]) => o[k]).map(x => x[1]).join(' · ')); }, 'min(460px,96vw)');
}
function toModel(p) { const f = M.r?.frame; return f ? { x: f.x0 + (p.x - f.ox) / f.sc, y: f.y1 - (p.y - f.oy) / f.sc } : null; }
const gx = () => M.r.grids.filter(g => g.x).map(g => g.c).sort((a, b) => a - b), gy = () => M.r.grids.filter(g => !g.x).map(g => g.c).sort((a, b) => a - b);
function snap(m) { let best = m, bd = 0.6; for (const x of gx()) for (const y of gy()) { const d = Math.hypot(x - m.x, y - m.y); if (d < bd) { bd = d; best = { x, y }; } } return best; }
function bay(m) { const X = gx(), Y = gy(); for (let i = 0; i < X.length - 1; i++) for (let j = 0; j < Y.length - 1; j++) if (m.x >= X[i] && m.x <= X[i + 1] && m.y >= Y[j] && m.y <= Y[j + 1]) return [X[i], Y[j], X[i + 1], Y[j + 1]]; return null; }
function segMid(m) { const X = gx(), Y = gy(); let b = null, bd = 1e9; for (const y of Y) for (let i = 0; i < X.length - 1; i++) { const d = Math.abs(y - m.y) + (m.x < X[i] || m.x > X[i + 1] ? 1e3 : 0); if (d < bd) { bd = d; b = { x: (X[i] + X[i + 1]) / 2, y }; } } for (const x of X) for (let j = 0; j < Y.length - 1; j++) { const d = Math.abs(x - m.x) + (m.y < Y[j] || m.y > Y[j + 1] ? 1e3 : 0); if (d < bd) { bd = d; b = { x, y: (Y[j] + Y[j + 1]) / 2 }; } } return b; }
function click(i, d, p, e) {
  const drag = Math.hypot(p.x - d.p.x, p.y - d.p.y) > 5;
  if (M.mode === 'select') {
    if (drag) { const cv = $(['#mP1', '#mP2'][i] + ' .cv'); const x0 = Math.min(p.x, d.p.x), x1 = Math.max(p.x, d.p.x), y0 = Math.min(p.y, d.p.y), y1 = Math.max(p.y, d.p.y);
      cv.querySelectorAll('[data-tag]').forEach(el => { let pts = []; if (el.tagName === 'line') pts = [[+el.getAttribute('x1'), +el.getAttribute('y1')], [+el.getAttribute('x2'), +el.getAttribute('y2')]]; else pts = el.getAttribute('points').split(' ').map(s => s.split(',').map(Number)); const inn = q => q[0] >= x0 && q[0] <= x1 && q[1] >= y0 && q[1] <= y1; if ((p.x < d.p.x ? pts.some(inn) : pts.every(inn)) && !M.sel.includes(el.dataset.tag)) M.sel.push(el.dataset.tag); }); }
    else { const t = e.target.closest('[data-tag]')?.dataset.tag; if (t) M.sel = M.sel.includes(t) ? M.sel.filter(x => x !== t) : [...M.sel, t]; }
    paint(); explorer(); msg(`Selected ${M.sel.length}`); return;
  }
  if (M.locked) { msg('Model is locked – Analyze ▸ Lock Model เพื่อปลดล็อก'); return; }
  if (M.mode === 'drawtruss' && M.views[i] !== 'plan') { drawClick(i, p); return; }   // v1.16.0 Truss วาดใน Elevation / 3-D ได้
  if (M.views[i] !== 'plan') { msg('คำสั่งวาดใช้ใน Plan View (Truss วาดได้ทั้ง Plan / Elevation / 3-D)'); return; }
  const m = toModel(p), m0 = toModel(d.p);
  if (M.mode.startsWith('quick') && drag) return call(M.mode, { x0: m0.x, y0: m0.y, x1: m.x, y1: m.y });
  if (M.mode === 'quickcol') { const s = snap(m); return call('quickcol', { x0: s.x - 0.01, y0: s.y - 0.01, x1: s.x + 0.01, y1: s.y + 0.01 }); }
  if (M.mode === 'quickbeam') { const s = segMid(m); if (s) call('quickbeam', { x0: s.x - 0.01, y0: s.y - 0.01, x1: s.x + 0.01, y1: s.y + 0.01 }); return; }
  if (M.mode === 'quickfloor' || M.mode === 'quicksecondary') { const b = bay(m); if (b) call(M.mode, { x0: b[0] + 0.01, y0: b[1] + 0.01, x1: b[2] - 0.01, y1: b[3] - 0.01 }); return; }
  if (DRAW2.has(M.mode)) { drawClick(i, p); return; }
  M.clicks.push(snap(m)); msg(`${M.mode}: ${M.clicks.length} จุด`);
  if (M.clicks.length === 2) {
    const [a, b] = M.clicks; M.clicks = [];
    if (M.mode === 'drawframe') { if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) call('column', { x0: a.x, y0: a.y }); else call('beam', { x0: a.x, y0: a.y, x1: b.x, y1: b.y }); M.clicks = [b]; }
    else if (M.mode === 'drawrect') call('floor', { x0: a.x, y0: a.y, x1: b.x, y1: b.y });
    else if (M.mode === 'drawtruss') trussWizard(a, b);
  }
}
async function drawClick(i, p) {   // v1.16.0 คลิกวาดด้วย Snap แบบ ETABS (+ ล็อกความยาว)
  const h = await snapAt(i, p); if (!h) return msg(M.views[i] === '3d' ? '3-D: คลิกใกล้จุดต่อ/จุดตัดกริด (Snap)' : 'คลิกในมุมมอง');
  if (M.clicks.length && M.clicks[0].view !== h.view) M.clicks = [];
  M.clicks.push(h); msg(`${M.mode}: จุดที่ ${M.clicks.length} (${h.kind || 'อิสระ'}) X ${(+h.mx).toFixed(3)} Y ${(+h.my).toFixed(3)}${h.mz != null ? ' Z ' + (+h.mz).toFixed(3) : ''}${h.dim ? ' • ' + h.dim : ''}`);
  if (M.clicks.length < 2) { overlay(i, h); return; }
  const [a, b] = M.clicks.slice(-2);
  if (M.mode === 'drawframe') { M.clicks = [b]; if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) call('column', { x0: a.x, y0: a.y }); else call('beam', { x0: a.x, y0: a.y, x1: b.x, y1: b.y }); return; }
  M.clicks = [];
  if (M.mode === 'drawrect') return call('floor', { x0: a.x, y0: a.y, x1: b.x, y1: b.y });
  if (M.mode === 'drawwall') return msg('Wall: ใช้ Quick Wall');
  if (M.mode === 'drawtruss') {
    if (Math.hypot(b.mx - a.mx, b.my - a.my) < 0.05) return msg('Truss: จุดเริ่ม–จุดปลายต้องห่างกันในแนวราบ (ช่วง S)');
    return trussWizard({ x: a.mx, y: a.my }, { x: b.mx, y: b.my }, a.mz);
  }
}
function tool() { drawBox(); $$('#mFly [data-c]').forEach(b => b.classList.toggle('on', b.dataset.c === M.mode)); const c = $('#mTool .cur'); if (c) c.textContent = M.mode === 'select' ? '' : '● ' + M.mode; }
function steps() {
  if (!STEPS) return;
  $('#mTool').innerHTML = STEPS.map((t, i) => `<button class="stp ${i === openStep ? 'open' : ''}" data-s="${i}" title="${esc(t.thai)}"><b>${esc(t.icon)}</b>${esc(t.title)}</button>`).join('') + '<span class="cur"></span>';
  const f = $('#mFly'); f.classList.toggle('on', openStep >= 0);
  if (openStep >= 0) { const t = STEPS[openStep]; f.innerHTML = `<div class="hd"><b>${esc(t.icon)} ${esc(t.title)} – ${esc(t.thai)}</b><label style="font-weight:400"><input type="checkbox" id="mPin" style="width:auto;min-height:0"> ปักหมุด</label><span data-x>✕</span></div>` + t.cmds.map(c => `<button data-c="${esc(c.c)}" style="${WEB_CMDS.has(c.c) ? '' : 'opacity:.45'}" title="${esc((c.tip || c.t) + (WEB_CMDS.has(c.c) ? '' : ' – ใช้ได้ในปลั๊กอิน AutoCAD (SDMODEL)'))}"><b>${esc(c.i)}</b>${esc(c.t)}</button>`).join(''); }
  else f.innerHTML = '<input type="checkbox" id="mPin" hidden>';
  tool();
}
// ---------------------------------------------------------------- dialogs
function dlg(html, onOk, wide) { const d = $('#mDlg'); $('#mDlgBox').innerHTML = html + `<div class="foot"><button data-x="c">Cancel</button><button class="pri" data-x="ok">OK</button></div>`; $('#mDlgBox').style.width = wide || ''; d.classList.add('on'); $('#mDlgBox').onclick = e => { const x = e.target.closest('[data-x]')?.dataset.x; if (x === 'c') d.classList.remove('on'); if (x === 'ok' && onOk() !== false) d.classList.remove('on'); }; }
const val = id => $('#' + id).value, num = (id, d) => { const v = parseFloat(val(id)); return isNaN(v) ? d : v; };
function newModel() {
  // Model Initialization → New Model Quick Templates (as ETABS)
  dlg(`<h3 style="margin:0 0 6px">Model Initialization</h3><fieldset><legend>Initialization Options</legend><label><input type="radio" name="mi"> Use Saved User Default Settings</label><br><label><input type="radio" name="mi"> Use Settings from a Model File</label><br><label><input type="radio" name="mi" checked> Use Built-in Settings With:</label>
    <div class="r"><span>Display Units</span><select><option>Metric MKS (kgf, m)</option></select></div><div class="r"><span>Steel Section Database</span><select><option>มอก. 1227 / JIS G3192</option></select></div><div class="r"><span>Steel Design Code</span><select><option>AISC 360-22</option></select></div><div class="r"><span>Concrete Design Code</span><select><option>ACI 318-19 / วสท. 011008-21</option></select></div></fieldset>
    <fieldset><legend>Thai Design Basis</legend><div class="r"><span>ชื่อโมเดล</span><input id="qName" value="NEW-MODEL"></div><div class="r"><span>จังหวัด</span><input id="qProv" value="กรุงเทพมหานคร"></div><div class="r"><span>การใช้อาคาร (Use)</span><select id="qUse">${['OFFICE', 'APARTMENT', 'HOUSE', 'STORAGE', 'FACTORY', 'PARKING', 'ROOF'].map(u => `<option>${u}</option>`).join('')}</select></div><div class="r"><span>บริเวณแผ่นดินไหว</span><select id="qSeis"><option value="0">0 – ไม่อยู่ในบริเวณควบคุม</option><option>1</option><option>2</option><option>3</option></select></div><div class="r"><span>f'c / fy (ksc)</span><span><input id="qFc" value="240" style="width:45%"> <input id="qFy" value="4000" style="width:45%"></span></div></fieldset>`, () => { setTimeout(quickTemplates, 0); });
}
function quickTemplates() {
  const K = [['Blank', 'Blank'], ['GridOnly', 'Grid Only'], ['SteelDeck', 'Steel Deck'], ['StaggeredTruss', 'Staggered Truss'], ['FlatSlab', 'Flat Slab'], ['FlatSlabPerimeterBeams', 'Flat Slab with Perimeter Beams'], ['WaffleSlab', 'Waffle Slab'], ['TwoWayRibbedSlab', 'Two Way or Ribbed Slab']];
  const ini = { name: val('qName'), province: val('qProv'), use: val('qUse'), seismic: +val('qSeis'), fc: num('qFc', 240), fy: num('qFy', 4000) };
  M.tpl = { ...ini, kind: 'GridOnly' };
  dlg(`<h3 style="margin:0 0 6px">New Model Quick Templates</h3><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
    <fieldset><legend>Grid Dimensions (Plan)</legend><label><input type="radio" name="qg" id="qUni" checked> Uniform Grid Spacing</label>
     <div class="r"><span>Number of Grid Lines in X Direction</span><input id="qNx" value="4"></div><div class="r"><span>Number of Grid Lines in Y Direction</span><input id="qNy" value="4"></div><div class="r"><span>Spacing of Grids in X Direction (m)</span><input id="qSx" value="8"></div><div class="r"><span>Spacing of Grids in Y Direction (m)</span><input id="qSy" value="8"></div>
     <label><input type="checkbox" id="qXnum"> Specify Grid Labeling Options (X = 1,2,3 / Y = A,B,C)</label><br><label><input type="radio" name="qg" id="qCus"> Custom Grid Spacing</label><div class="r"><span>X spacings (m) e.g. 3x8,6</span><input id="qCx" value="8,8,8"></div><div class="r"><span>Y spacings (m)</span><input id="qCy" value="8,8,8"></div></fieldset>
    <fieldset><legend>Story Dimensions</legend><label><input type="radio" name="qs" id="qSim" checked> Simple Story Data</label><div class="r"><span>Number of Stories</span><input id="qNs" value="4"></div><div class="r"><span>Typical Story Height (m)</span><input id="qTh" value="3"></div><div class="r"><span>Bottom Story Height (m)</span><input id="qBh" value="3"></div>
     <label><input type="radio" name="qs" id="qCst"> Custom Story Data</label><div class="r"><span>Name=Height; … (bottom → top)</span><input id="qCs" value="Story1=4;Story2=3.5;Story3=3.5"></div></fieldset></div>
    <fieldset><legend>Add Structural Objects</legend><div class="mGal" id="qGal">${K.map(k => `<div data-k="${k[0]}" class="${k[0] === 'GridOnly' ? 'on' : ''}"><b style="font-size:26px;display:block">${{ Blank: '⬜', GridOnly: '#', SteelDeck: '▤', StaggeredTruss: '⋈', FlatSlab: '▬', FlatSlabPerimeterBeams: '▣', WaffleSlab: '▦', TwoWayRibbedSlab: '⊞' }[k[0]]}</b>${k[1]}</div>`).join('')}</div>
     <div class="r"><span>Column / Beam section (e.g. 40x40 / 30x60 or H …)</span><span><input id="qCol" placeholder="default" style="width:45%"> <input id="qBeam" placeholder="default" style="width:45%"></span></div><div class="r"><span>Slab thickness (m) · SDL · Live (kg/m², 0 = กฎกระทรวง)</span><span><input id="qSlab" value="0" style="width:30%"> <input id="qSdl" value="150" style="width:30%"> <input id="qLive" value="0" style="width:30%"></span></div></fieldset>`,
    () => { Object.assign(M.tpl, { nx: num('qNx', 4), ny: num('qNy', 4), sx: num('qSx', 8), sy: num('qSy', 8), custom: $('#qCus').checked, cx: val('qCx'), cy: val('qCy'), xnum: $('#qXnum').checked, customStory: $('#qCst').checked, ns: num('qNs', 4), th: num('qTh', 3), bh: num('qBh', 3), cs: val('qCs'), col: val('qCol'), beam: val('qBeam'), slab: num('qSlab', 0), sdl: num('qSdl', 150), live: num('qLive', 0) });
      M.e2k = ''; M.sel = []; M.undo = []; M.deformed = M.ratios = M.locked = false; M.story = ''; call('', { template: M.tpl }); }, 'min(980px,96vw)');
  $('#qGal').onclick = e => { const t = e.target.closest('[data-k]'); if (!t) return; $$('#qGal>div').forEach(x => x.classList.toggle('on', x === t)); M.tpl.kind = t.dataset.k; };
}
async function trussWizard(a, b, z0) {   // v1.16.0 z0 = ระดับคอร์ดล่าง (วาดใน Elevation / 3-D)
  const L = Math.hypot(b.x - a.x, b.y - a.y), lib = M.lib || await api('trussLibrary', {});
  const alongX = Math.abs(b.x - a.x) > Math.abs(b.y - a.y), perp = alongX ? gy() : gx(); let sp = 5; if (perp.length > 1) sp = Math.min(...perp.slice(1).map((v, k) => v - perp[k]));
  const T = M.truss = { key: 'howe', S: +L.toFixed(3), H: +Math.max(1, L / 5).toFixed(2), N: Math.max(4, Math.round(L / 1.5 / 2) * 2), heelL: 0, heelR: 0, ovL: 0, ovR: 0, belly: 0, hd: 0, web: '', diag: '', cant: false, secT: '2L 75x75x6', secB: '2L 75x75x6', secV: '2L 50x50x5', secD: '2L 50x50x5', spacing: +sp.toFixed(3), dl: 20, ll: 50, wu: 0, panels: '', pmax: 1.5, lockS: true };
  const F = [['S', 'ช่วงกว้าง S (m)'], ['H', 'ความสูงสัน H (m)'], ['N', 'จำนวนช่อง (คู่)'], ['heelL', 'สูงปลายซ้าย heel L (m)'], ['heelR', 'สูงปลายขวา heel R (m)'], ['ovL', 'ยื่นชายคาซ้าย (m)'], ['ovR', 'ยื่นชายคาขวา (m)'], ['belly', 'ยกท้องกลางช่วง (m)'], ['hd', 'ความลึกปลาย hd (m) — 0 = อัตโนมัติ'], ['secT', 'หน้าตัด บน (Upper) TC'], ['secB', 'หน้าตัด ล่าง (Lower) BC'], ['secV', 'หน้าตัด ตั้ง (Vertical) VT'], ['secD', 'หน้าตัด ทแยง (Diagonal) DG'], ['spacing', 'ระยะห่าง Truss (m)'], ['dl', 'SDL หลังคา (kg/m²)'], ['ll', 'LIVE หลังคา (kg/m²)'], ['wu', 'WUP ลมดูดขึ้น (kg/m²)']];
  dlg(`<div class="r"><b>ชนิดโครงสร้าง</b><select><option>▲ Roof Truss (โครงหลังคา)</option></select></div><div id="twPrev" style="border:1px solid #ccc;height:260px"></div>
    <div style="font-weight:700;color:#1e62d0;margin:6px 0">เลือกรูปแบบโครงหลังคาที่ต้องการ (คลิกรูป)</div><div class="mGal" id="twGal">${lib.map(l => `<div data-k="${l.k}" class="${l.k === T.key ? 'on' : ''}" title="${esc(l.thai)}">${l.svg}<br>${esc(l.name)}</div>`).join('')}</div>
    <fieldset style="border-color:#c0392b"><legend style="color:#c0392b">ช่วง S และระยะลูกตั้ง (v1.16.0)</legend>
      <div class="r"><span>ช่วง S (m) – ระยะที่คลิก ${(Math.hypot(b.x - a.x, b.y - a.y)).toFixed(3)} m${z0 != null ? ` • คอร์ดล่าง Z = ${(+z0).toFixed(3)} m` : ''}</span><span style="display:flex;gap:6px;align-items:center"><input data-f="S" value="${T.S}" style="width:110px"> <label><input type="checkbox" id="twLock" checked style="width:auto;min-height:0"> 🔒 ล็อกความยาว S</label></span></div>
      <div class="r"><span>ระยะลูกตั้ง Auto: แต่ละช่อง ≤ (m) <small class="mut">0 = ใช้จำนวนช่อง N</small></span><input data-f="pmax" value="${T.pmax}"></div>
      <div class="r"><span>ระยะลูกตั้งกำหนดเอง (m) <small class="mut">เช่น 1.2,*,*,*,1.2 หรือ 4x1.5,2x2 – "*" = แบ่งระยะที่เหลือ, ว่าง = Auto</small></span><input data-f="panels" value="" placeholder="Auto"></div>
      <div id="twPan" class="mut" style="font-size:12px"></div></fieldset>
    ${F.filter(f => f[0] !== 'S').map(f => `<div class="r"><span>${f[1]}</span><input data-f="${f[0]}" value="${esc(T[f[0]])}"></div>`).join('')}
    <div class="r"><span>ลายเว็บ (Web)</span><select data-f="web"><option value="">(ตามรูปแบบ)</option><option value="pv">ตั้ง + ทแยง (Pratt/Howe)</option><option value="warren">Warren — ซิกแซก</option><option value="mwarren">Modified Warren — ซิกแซก + ตั้ง</option><option value="fan">Fan / Fink — ทแยงคู่ + ตั้ง</option></select></div>
    <div class="r"><span>รูปแบบทแยง</span><select data-f="diag"><option value="">(ตามรูปแบบ)</option><option value="pratt">⟋ ⟍ Pratt — ชี้เข้าหากลาง</option><option value="howe">⟍ ⟋ Howe — ชี้ออกจากกลาง</option><option value="right">⟋ ⟋ เอียงขวาทางเดียว</option><option value="left">⟍ ⟍ เอียงซ้ายทางเดียว</option></select></div>
    <label><input type="checkbox" id="twAll" checked> สร้างทุกเส้นกริดที่ขนานกัน</label> &nbsp; <label><input type="checkbox" id="twPur" checked> เพิ่มแป (Purlin) เชื่อมคอร์ดบน</label>`,
    () => { read(); const L0 = Math.hypot(b.x - a.x, b.y - a.y) || 1, k = (T.S || L0) / L0; call('truss', { truss: T, x0: a.x, y0: a.y, x1: a.x + (b.x - a.x) * k, y1: a.y + (b.y - a.y) * k, z0: z0 != null ? z0 : undefined, allParallel: $('#twAll').checked, purlins: $('#twPur').checked }); M.mode = 'select'; tool(); if (M.views.every(v => v === 'plan')) M.views[1] = '3d'; }, 'min(920px,96vw)');
  const read = () => { $$('#mDlgBox [data-f]').forEach(el => { const k = el.dataset.f; T[k] = /^sec|web|diag|panels/.test(k) ? el.value : parseFloat(el.value) || 0; }); T.lockS = $('#twLock').checked; };
  const prev = async () => { read(); try { const r = await api('trussPreview', { truss: T }); $('#twPrev').innerHTML = r.svg; $('#twPan').innerHTML = `ระยะลูกตั้งที่ใช้: <b>${esc(r.panels)}</b> m • S = <b>${(+r.S).toFixed(3)}</b> m ${esc(r.note || '')}`; if (!T.lockS && Math.abs(r.S - T.S) > 1e-6) { T.S = +(+r.S).toFixed(4); $('#mDlgBox [data-f=S]').value = T.S; } } catch (e) {} };
  $('#twLock').onchange = prev;
  $('#twGal').onclick = e => { const t = e.target.closest('[data-k]'); if (!t) return; $$('#twGal>div').forEach(x => x.classList.toggle('on', x === t)); T.key = t.dataset.k; $('#mDlgBox [data-f=web]').value = ''; $('#mDlgBox [data-f=diag]').value = ''; prev(); };
  $$('#mDlgBox [data-f]').forEach(el => el.oninput = prev);
  prev();
}
const defView = () => ({ colorBy: 'Objects', pattern: 'LIVE', on: VIEW_ITEMS.items.filter(i => i.def).map(i => i.key) });
function viewOptions() {
  const v = M.view || defView(), on = new Set(v.on), tabs = [...new Set(VIEW_ITEMS.items.map(i => i.tab))];
  // v1.13.1 ETABS layout: group boxes in two columns (col 0 left, col 1 right, col 2 full width below)
  const box = (t, g, c) => `<fieldset><legend>${esc(g)}</legend>${VIEW_ITEMS.items.filter(i => i.tab === t && i.group === g).map(i => `<label style="display:${c === 2 ? 'inline-block;margin-right:18px' : 'block'};margin-left:${i.key === 'JointsInvisible' ? 18 : 0}px"><input type="checkbox" data-vk="${i.key}" ${on.has(i.key) ? 'checked' : ''} style="width:auto;min-height:0"> ${esc(i.text)}</label>`).join('')}</fieldset>`;
  const gs = (t, c) => [...new Set(VIEW_ITEMS.items.filter(i => i.tab === t && (i.col ?? 0) === c).map(i => i.group))].map(g => box(t, g, c)).join('');
  const grp = t => `<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;align-items:start"><div>${gs(t, 0)}</div><div>${gs(t, 1)}</div></div>${gs(t, 2)}`;
  dlg(`<h3 style="margin:0 0 6px">Set View Options</h3><div class="seg" id="voTabs">${tabs.map((t, k) => `<button data-t="${k}" class="${k ? '' : 'on'}" style="min-height:26px;padding:2px 10px;background:#f0f0f0;color:#111">${esc(t)}</button>`).join(' ')}</div>
    ${tabs.map((t, k) => `<div data-tp="${k}" style="display:${k ? 'none' : 'block'}">${k === 0 ? `<div class="r"><span>View by Colors of</span><select id="voCol">${VIEW_ITEMS.colors.map(c => `<option ${c === v.colorBy ? 'selected' : ''}>${c}</option>`).join('')}</select></div>` : ''}${t.startsWith('Display') ? `<div class="r"><span>Load Pattern (Load Assigns)</span><select id="voPat">${['DEAD','SDL','LIVE','WX','WY','WUP','EX','EY'].map(c => `<option ${c === v.pattern ? 'selected' : ''}>${c}</option>`).join('')}</select></div>` : ''}${grp(t)}</div>`).join('')}
    <label><input type="checkbox" id="voAll" checked style="width:auto;min-height:0"> Apply to All Windows</label> &nbsp; <button id="voDef" style="background:#f0f0f0;color:#111">Set to Default View Options</button>`,
    () => { M.view = { colorBy: $('#voCol').value, pattern: $('#voPat')?.value || 'LIVE', on: $$('#mDlgBox [data-vk]').filter(x => x.checked).map(x => x.dataset.vk) }; if (M.view.colorBy === 'Design Ratios') M.ratios = true; call('', {}, false); }, 'min(760px,96vw)');
  $('#voTabs').onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; $$('#voTabs button').forEach(x => x.classList.toggle('on', x === b)); $$('#mDlgBox [data-tp]').forEach(x => x.style.display = x.dataset.tp === b.dataset.t ? 'block' : 'none'); };
  $('#voDef').onclick = () => { const d = defView(); $$('#mDlgBox [data-vk]').forEach(x => x.checked = d.on.includes(x.dataset.vk)); $('#voCol').value = 'Objects'; };
}
function table(ts) {
  dlg(`<h3 style="margin:0">Show Tables</h3><div id="mTbl">${ts.map(t => `<details ${t === ts[0] ? 'open' : ''}><summary><b>${esc(t.title)}</b> (${t.rows.length})</summary><div style="max-height:50vh;overflow:auto"><table><tr>${t.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr>${t.rows.map(r => `<tr>${r.map(c => `<td style="${c === 'NG' ? 'background:#ffcdd2' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div></details>`).join('')}</div>`, () => {}, 'min(1100px,96vw)');
}
function exec(c, t = '') {
  const r = M.r;
  const need = () => { if (!M.e2k) { msg('ยังไม่มีโมเดล – File ▸ New Model'); return false; } return true; };
  switch (c) {
    case 'new': return newModel();
    case 'displayopt': return viewOptions();
    case 'gridvis': { M.view = M.view || defView(); const on = new Set(M.view.on); on.has('GridLines') ? on.delete('GridLines') : on.add('GridLines'); M.view.on = [...on]; return call('', {}, false); }
    case 'pan': return msg('Pan: ใช้ปุ่มกลาง/ล้อเมาส์ใน 3-D');
    case 'rotate3d': M.yaw += 30; return call('', {}, false);
    case 'open': $('#mFile').onchange = async () => { const f = $('#mFile').files[0]; $('#mFile').value = ''; if (f) { M.e2k = await f.text(); M.undo = []; M.sel = []; M.story = ''; call(); } }; return $('#mFile').click();
    case 'recent': try { M.e2k = localStorage.getItem('sdweb.model') || ''; } catch (e) {} return call();
    case 'save': case 'saveas': if (need()) window.sdSave((r?.name || 'model').replace(/[^\w\-ก-๙ ]/g, '_') + '.e2k', M.e2k, 'text/plain'); return;
    case 'readplan': {   // v1.14.0 อ่านแบบ DXF / SD_LAYOUT.json (Bobo อ่าน PDF/รูป) → โมเดล
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.dxf,.json';
      inp.onchange = async () => { const f = inp.files[0]; if (!f) return; const txt = await f.text(); const isJson = txt.trim().startsWith('{');
        const ns = isJson ? 1 : +(prompt('จำนวนชั้น (ผังนี้ใช้ทุกชั้น)', '2') || 2), hh = isJson ? 3500 : +(prompt('ความสูงชั้น (mm)', '3500') || 3500), use = isJson ? '' : (prompt('การใช้อาคาร (RESIDENCE / OFFICE / …)', 'RESIDENCE') || '');
        try { const x = await api('layoutModel', { text: txt, name: f.name, stories: ns, height: hh, use }); M.e2k = x.e2k; M.undo = []; M.sel = []; M.story = ''; $('#mStart').style.display = 'none'; msg('อ่านแบบ: ' + x.notes + ' • File ▸ Save = บันทึก .e2k (เลือกที่บันทึกในเบราว์เซอร์)'); call(); } catch (e) { msg(e.message); } };
      inp.click(); return;
    }
    case 'importlayout': {   // v1.14.9 นำเข้าผลอ่านแบบ: SD_LAYOUT.json (Bobo) หรือ .e2k
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,.e2k';
      inp.onchange = async () => { const f = inp.files[0]; if (!f) return; const txt = await f.text();
        try {
          if (/\.e2k$/i.test(f.name)) M.e2k = txt;
          else { const x = await api('layoutModel', { text: txt, name: f.name, stories: 1, height: 3500, use: '' }); M.e2k = x.e2k; msg('นำเข้าผลอ่านแบบ: ' + x.notes + ' • File ▸ Save = บันทึก .e2k'); }
          M.undo = []; M.sel = []; M.story = ''; $('#mStart').style.display = 'none'; call();
        } catch (e) { msg(e.message); } };
      inp.click(); return;
    }
    case 'examples': { const n = prompt('ตัวอย่าง: CR-APT5 / KK-WAREHOUSE / KK-OFFICE', 'KK-OFFICE'); if (!n) return; api('etabsExample', { name: n.trim() }).then(x => { M.e2k = x.e2k; M.sel = []; M.story = ''; call(); }).catch(e => msg(e.message)); return; }
    case 'showe2k': if (need()) table([{ title: 'Input .e2k', head: ['line'], rows: M.e2k.split('\n').map(l => [l]) }]); return;
    case 'close': M.e2k = ''; M.r = null; $('#mStart').style.display = ''; return;
    case 'undo': if (M.undo.length) { M.redo.push(M.e2k); M.e2k = M.undo.pop(); call('', {}, false); } return;
    case 'redo': if (M.redo.length) { M.undo.push(M.e2k); M.e2k = M.redo.pop(); call('', {}, false); } return;
    case 'delete': if (need() && M.sel.length) call('delete'); return;
    case 'replicate': if (need() && M.sel.length && confirm('Replicate ที่เลือกไปทุกชั้น?')) call('replicate'); return;
    case 'relabel': return need() && call('relabel');
    case 'view3d': M.views[M.act] = '3d'; return paint();
    case 'viewplan': M.views[M.act] = 'plan'; return paint();
    case 'viewelev': M.views[M.act] = 'elev'; return paint();
    case 'storyup': case 'storydown': { if (!r) return; const st = r.stories.map(s => s.n), i = st.indexOf(M.story), j = c === 'storyup' ? Math.min(st.length - 1, i + 1) : Math.max(1, i - 1); M.story = st[j]; return call('', {}, false); }
    case 'rot': M.yaw += 30; return call('', {}, false);
    case 'zoomin': M.zoom *= 1.25; return call('', {}, false);
    case 'zoomout': M.zoom /= 1.25; return call('', {}, false);
    case 'zoomfull': case 'refresh': M.zoom = 1; M.yaw = -60; M.pitch = 32; return call('', {}, false);
    case 'snap': case 'snaponly': return snapDialog();   // v1.16.0 Draw ▸ Snap Options (ETABS)
    case 'select': case 'drawframe': case 'quickbeam': case 'quickcol': case 'quicksecondary': case 'drawrect': case 'quickfloor': case 'drawtruss':
      M.mode = c; M.clicks = []; tool(); if (c !== 'select' && c !== 'drawtruss') { M.views[M.act] = 'plan'; paint(); }
      return msg({ select: 'Select: คลิก / ลากกรอบ', drawframe: 'คลิก 2 จุด (จุดเดิมซ้ำ = เสา) · Esc = จบ', quickbeam: 'คลิกใกล้เส้นกริด หรือลากกรอบ', quickcol: 'คลิกจุดตัดกริด หรือลากกรอบ', quicksecondary: 'คลิกใน bay', drawrect: 'คลิก 2 มุม', quickfloor: 'คลิกใน bay หรือลากกรอบ', drawtruss: 'Draw Roof Truss: คลิกจุดเริ่มช่วง → จุดปลายช่วง → Truss Wizard' }[c]);
    case 'selall': $$('#mP1 [data-tag], #mP2 [data-tag]').forEach(el => { if (!M.sel.includes(el.dataset.tag)) M.sel.push(el.dataset.tag); }); paint(); explorer(); return msg(`Selected ${M.sel.length}`);
    case 'clearsel': M.sel = []; paint(); explorer(); return;
    case 'invsel': { const all = [...new Set($$('#mP1 [data-tag], #mP2 [data-tag]').map(e => e.dataset.tag))]; M.sel = all.filter(t => !M.sel.includes(t)); paint(); return; }
    case 'assignsec': { if (!need() || !M.sel.length) return msg('เลือกชิ้นส่วนก่อน'); const s = prompt('Frame section:\n' + r.sections.join(', '), r.sections[0]); if (s) call('assignsec', { sec: s.trim() }); return; }
    case 'shellload': { if (!need() || !M.sel.length) return msg('เลือกพื้นก่อน'); const p = prompt('Load Pattern', 'LIVE'), q = prompt('q (kg/m²)', '200'); if (p && q) call('shellload', { pattern: p, q: +q }); return; }
    case 'check': return need() && call('check');
    case 'run': M.locked = true; M.deformed = true; M.views[1] = '3d'; return need() && call('run');
    case 'lock': M.locked = !M.locked; if (!M.locked) M.deformed = M.ratios = false; msg(M.locked ? 'Model locked' : 'Model unlocked'); return call('', {}, false);
    case 'deformed': { if (!need()) return; const k = prompt('Load case: DEAD SDL LIVE WX WY WUP EX EY', M.case); if (!k) return; M.case = k.trim().toUpperCase(); M.deformed = true; if (M.views.every(v => v === 'plan')) M.views[1] = '3d'; return call('', {}, false); }
    case 'undeformed': M.deformed = false; M.ratios = false; return call('', {}, false);
    case 'tables': case 'reactions': case 'forces': return need() && call('tables', { design: M.ratios });
    case 'designsteel': case 'designconc': case 'ratios': case 'verify': M.ratios = true; M.deformed = false; M.locked = true; return need() && call('design');
    case 'report': case 'summary': if (need()) { msg('กำลังออกแบบและจัดทำรายการคำนวณ …'); window.sdEtabsLoad(M.e2k, (r?.name || 'model') + '.e2k', 'vRep').catch(e => msg(e.message)); } return;
    case 'detail': case 'toproject': if (need()) { msg('Detailing → ผังโครงสร้าง + ชิ้นส่วน (แท็บ 1)'); window.sdEtabsLoad(M.e2k, (r?.name || 'model') + '.e2k', 'vPlan').catch(e => msg(e.message)); } return;
    case 'help': return alert('StructDetailing Model (ETABS-style)\nFile ▸ New Model → Model Initialization → Quick Templates\nDraw ▸ Quick Draw (คลิก/ลากกรอบใน Plan View), Draw Roof Truss (Truss Wizard)\nAnalyze ▸ Run Analysis (F5) → Display ▸ Deformed Shape (F6), Show Tables (Ctrl+T)\nDesign ▸ Start Design/Check → สีอัตราส่วน\nDetailing / Create Report → แท็บ 1 / แท็บ 4\n3-D: คลิกขวาลาก = หมุน, ล้อเมาส์ = ซูม');
    case 'about': return alert('StructDetailing Model – ETABS-style modeller (not ETABS). Thai design: กฎกระทรวง 2566, ACI 318-19, AISC 360-22');
    case 'exit': return;
  }
  msg(`"${t || c}" – คำสั่งนี้ของ ETABS ยังไม่มีในเว็บ (แสดงไว้ครบตามเมนู) – ใช้ปลั๊กอิน AutoCAD (SDMODEL) สำหรับคำสั่งเต็ม`);
}
window.sdModel = M; window.sdModelExec = (c) => { if (!shown) { bindModel(); shown = true; } exec(c); };   // v1.15.0 SDB menu → Model window commands
let shown = false; new MutationObserver(() => { const on = $('#vModel').classList.contains('on'); if (on && !shown) { bindModel(); if (M.r) call('', {}, false); } shown = on; }).observe($('#vModel'), { attributes: true, attributeFilter: ['class'] });
}
