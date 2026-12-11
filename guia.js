'use strict';

const G = GUIDE, Wd = G.world, ROAD = Wd.ROAD, C = Wd.CAR;
const DEG = Math.PI / 180;
const EYE = { lf: 1.4, lr: -0.37, h: 1.15 };
const CAB = { pillarL: [-22, -34], pillarR: [50, 62], innerMirror: 31, mirrorL: -55, mirrorR: 70 };
const COL = {
  grass: '#4d6a35', walk: '#8d897e', asphalt: '#3c3f45', white: '#ecebe6', yellow: '#f2c230',
  cone: '#ff7a1f', car: '#2f6fe0', carDark: '#1c4aa6', glass: '#16202e', path: 'rgba(255,255,255,0.85)',
  sight: '#ffcf1f', bad: '#ff5252', ok: '#44d486',
};
const CONE_R = 0.18;

const fwd = h => ({ x: Math.sin(h), y: Math.cos(h) });
const rgt = h => ({ x: Math.cos(h), y: -Math.sin(h) });
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const carPt = (s, lf, lr) => { const f = fwd(s.h), r = rgt(s.h); return { x: s.x + f.x * lf + r.x * lr, y: s.y + f.y * lf + r.y * lr }; };
const center = s => carPt(s, C.length / 2 - C.rearOH, 0);
const eyeOf = s => carPt(s, EYE.lf, EYE.lr);
const frontOH = C.length - C.wheelbase - C.rearOH;

function sizeCanvas(cv) {
  const ratio = parseFloat(cv.dataset.ratio || '0.75');
  const w = cv.clientWidth || 320, dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.round(w * dpr), H = Math.round(w * ratio * dpr);
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  cv.style.height = `${w * ratio}px`;
  const ctx = cv.getContext('2d');
  return { ctx, W, H, dpr };
}

function makeView(W, H, cx, cy, s) {
  const T = (x, y) => [W / 2 + (x - cx) * s, H / 2 - (y - cy) * s];
  return { W, H, cx, cy, s, T };
}

function pill(ctx, text, x, y, opt = {}) {
  const size = opt.size || 13, dpr = opt.dpr || 1;
  ctx.font = `700 ${size * dpr}px Barlow, sans-serif`;
  const w = ctx.measureText(text).width + 12 * dpr, h = (size + 8) * dpr;
  let bx = opt.align === 'left' ? x : opt.align === 'right' ? x - w : x - w / 2;
  bx = clamp(bx, 4 * dpr, ctx.canvas.width - w - 4 * dpr);
  const by = clamp(y - h / 2, 4 * dpr, ctx.canvas.height - h - 4 * dpr);
  ctx.fillStyle = opt.bg || 'rgba(12,13,16,0.82)';
  ctx.beginPath();
  ctx.roundRect ? ctx.roundRect(bx, by, w, h, h / 2) : ctx.rect(bx, by, w, h);
  ctx.fill();
  ctx.fillStyle = opt.color || '#fff';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + 6 * dpr, by + h / 2 + 0.5);
  return { x: bx, y: by, w, h };
}

function drawWorld(ctx, v, opt = {}) {
  const { T, s, W, H } = v;
  const y0 = v.cy - H / 2 / s - 2, y1 = v.cy + H / 2 / s + 2;
  ctx.fillStyle = COL.grass;
  ctx.fillRect(0, 0, W, H);
  const rect = (xa, ya, xb, yb, fill) => {
    const [ax, ay] = T(xa, ya), [bx, by] = T(xb, yb);
    ctx.fillStyle = fill;
    ctx.fillRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
  };
  rect(0, y0, 3.2, y1, COL.walk);
  rect(ROAD.left, y0, ROAD.right, y1, COL.asphalt);
  rect(0, y0, 0.16, y1, COL.yellow);
  rect(ROAD.left - 0.16, y0, ROAD.left, y1, COL.yellow);
  rect(ROAD.parkLine - 0.06, y0, ROAD.parkLine + 0.06, y1, COL.white);
  for (let y = Math.floor(y0 / 8) * 8; y < y1; y += 8) rect(ROAD.center - 0.06, y, ROAD.center + 0.06, y + 3.5, COL.white);
  rect(-2.6, Wd.REV_LINE - 0.08, 0, Wd.REV_LINE + 0.08, COL.white);
  for (const b of Wd.bays) {
    rect(-Wd.BAY_DEPTH, b.y0 - 0.05, 0, b.y0 + 0.05, COL.yellow);
    rect(-Wd.BAY_DEPTH, b.y1 - 0.05, 0, b.y1 + 0.05, COL.yellow);
    if (s > 6) { const [tx, ty] = T(-Wd.BAY_DEPTH / 2, (b.y0 + b.y1) / 2); ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.font = `800 ${Math.round(s * 1.3)}px "Barlow Condensed", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(b.n), tx, ty); ctx.textAlign = 'left'; }
  }
  rect(-Wd.BAY_DEPTH - 0.05, Wd.bays[0].y0, -Wd.BAY_DEPTH + 0.05, Wd.bays[2].y1, COL.yellow);
  for (const f of Wd.fences) {
    rect(f.cx - f.hx - 0.03, f.cy - 0.11, f.cx + f.hx + 0.03, f.cy + 0.11, '#1a1c20');
    rect(f.cx - f.hx, f.cy - 0.08, f.cx + f.hx, f.cy + 0.08, '#e9ebef');
    for (let t = f.cx - f.hx + 0.2; t < f.cx + f.hx; t += 0.4) rect(t, f.cy - 0.08, t + 0.18, f.cy + 0.08, '#d8352c');
  }
  for (const b of Wd.blocks) rect(b.cx - b.hx, b.cy - b.hy, b.cx + b.hx, b.cy + b.hy, b.red ? '#d6332c' : '#f1f1ee');
  for (const b of Wd.bollards) { const [x, y] = T(b.x, b.y); ctx.fillStyle = COL.yellow; ctx.beginPath(); ctx.arc(x, y, Math.max(2.5, 0.1 * s), 0, Math.PI * 2); ctx.fill(); }
  const knocked = new Set(opt.knocked || []);
  const cs = Wd.cones.filter(c => c.idx >= 0);
  ctx.strokeStyle = 'rgba(216,53,44,0.9)';
  ctx.lineWidth = Math.max(1, 0.04 * s);
  ctx.beginPath();
  cs.forEach((c, i) => { const [x, y] = T(c.x, c.y); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
  ctx.stroke();
  for (const c of Wd.cones) {
    const [x, y] = T(c.x, c.y), r = Math.max(3, CONE_R * s);
    if (knocked.has(c.idx)) {
      ctx.save(); ctx.translate(x + r * 0.8, y - r * 0.4); ctx.rotate(0.9);
      ctx.fillStyle = COL.cone; ctx.fillRect(-r * 1.6, -r * 0.5, r * 3.2, r);
      ctx.restore();
      continue;
    }
    ctx.fillStyle = COL.cone; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, r * 0.55, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = COL.cone; ctx.beginPath(); ctx.arc(x, y, r * 0.3, 0, Math.PI * 2); ctx.fill();
  }
}

function drawCar(ctx, v, st, opt = {}) {
  const f = fwd(st.h), r = rgt(st.h), s = v.s;
  const [ox, oy] = v.T(st.x, st.y);
  ctx.save();
  ctx.transform(s * r.x, -s * r.y, s * f.x, -s * f.y, ox, oy);
  const hw = C.width / 2, a = -C.rearOH, b = C.wheelbase + frontOH;
  if (opt.ghost) {
    ctx.globalAlpha = opt.ghost;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(-hw, a, C.width, C.length, 0.35) : ctx.rect(-hw, a, C.width, C.length); ctx.fill();
    ctx.restore();
    return;
  }
  const delta = (st.w || 0) / 540 * C.maxSteer;
  ctx.fillStyle = '#111';
  for (const [lf, lr, ang] of [[0, -0.76, 0], [0, 0.76, 0], [C.wheelbase, -0.76, delta], [C.wheelbase, 0.76, delta]]) {
    ctx.save(); ctx.translate(lr, lf); ctx.rotate(-ang); ctx.fillRect(-0.11, -0.32, 0.22, 0.64); ctx.restore();
  }
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath(); ctx.roundRect ? ctx.roundRect(-hw + 0.08, a - 0.06, C.width, C.length, 0.35) : ctx.rect(-hw, a, C.width, C.length); ctx.fill();
  ctx.fillStyle = opt.color || COL.car;
  ctx.beginPath(); ctx.roundRect ? ctx.roundRect(-hw, a, C.width, C.length, 0.38) : ctx.rect(-hw, a, C.width, C.length); ctx.fill();
  ctx.fillStyle = COL.glass;
  ctx.beginPath(); ctx.moveTo(-0.74, 2.35); ctx.lineTo(0.74, 2.35); ctx.lineTo(0.66, 1.6); ctx.lineTo(-0.66, 1.6); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-0.66, -0.05); ctx.lineTo(0.66, -0.05); ctx.lineTo(0.72, -0.4); ctx.lineTo(-0.72, -0.4); ctx.closePath(); ctx.fill();
  ctx.fillStyle = opt.dark || COL.carDark;
  ctx.fillRect(-0.66, -0.05, 1.32, 1.65);
  ctx.fillStyle = opt.color || COL.car;
  ctx.fillRect(-0.06, 2.4, 0.12, 0.9);
  ctx.fillStyle = '#0d0f13';
  ctx.fillRect(-hw - 0.17, 2.0, 0.2, 0.12);
  ctx.fillRect(hw - 0.03, 2.0, 0.2, 0.12);
  ctx.fillStyle = '#fff6c8';
  ctx.fillRect(-0.72, b - 0.1, 0.3, 0.08); ctx.fillRect(0.42, b - 0.1, 0.3, 0.08);
  ctx.fillStyle = '#e23b3b';
  ctx.fillRect(-0.74, a + 0.02, 0.28, 0.07); ctx.fillRect(0.46, a + 0.02, 0.28, 0.07);
  if (opt.eye) {
    ctx.fillStyle = COL.sight;
    ctx.beginPath(); ctx.arc(EYE.lr, EYE.lf, 0.16, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#111'; ctx.lineWidth = 0.05; ctx.stroke();
  }
  ctx.restore();
}

function drawPath(ctx, v, frames, i0, i1, color = COL.path) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, 0.06 * v.s);
  ctx.setLineDash([0.3 * v.s, 0.22 * v.s]);
  ctx.beginPath();
  for (let i = i0; i <= i1; i++) { const c = center(frames[i]); const [x, y] = v.T(c.x, c.y); if (i === i0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
  ctx.stroke();
  ctx.restore();
}

function ring(ctx, v, x, y, color, rad = 0.55) {
  const [sx, sy] = v.T(x, y);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.5, 0.08 * v.s);
  ctx.beginPath(); ctx.arc(sx, sy, Math.max(10, rad * v.s), 0, Math.PI * 2); ctx.stroke();
}

function sightLine(ctx, v, st, cone) {
  const e = eyeOf(st);
  const [ax, ay] = v.T(e.x, e.y), [bx, by] = v.T(cone.x, cone.y);
  ctx.save();
  ctx.strokeStyle = COL.sight;
  ctx.lineWidth = Math.max(2, 0.06 * v.s);
  ctx.setLineDash([0.18 * v.s, 0.14 * v.s]);
  ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
  ctx.restore();
}

function slalomView(W, H, st, span = 15) {
  const c = center(st);
  const s = H / span;
  const cx = clamp(lerp(c.x, ROAD.center, 0.5), ROAD.left + W / 2 / s - 1.2, 1.6 - W / 2 / s + 0.2);
  return makeView(W, H, W / s > 13 ? -4.2 : cx, c.y + 2.2, s);
}

function viewAngle(st, p) {
  const e = eyeOf(st), f = fwd(st.h), r = rgt(st.h);
  const d = { x: p.x - e.x, y: p.y - e.y };
  const lf = d.x * f.x + d.y * f.y, lr = d.x * r.x + d.y * r.y;
  return { ang: Math.atan2(lr, lf) / DEG, dist: Math.hypot(lf, lr), lf, lr };
}

function drawCabin(ctx, W, H, st, opt = {}) {
  const k = W / 200, hz = H * 0.36;
  const X = a => W / 2 + a * k;
  const Y = (z, dist) => hz + Math.atan2(EYE.h - z, Math.max(dist, 0.3)) / DEG * k;
  const sky = ctx.createLinearGradient(0, 0, 0, hz);
  sky.addColorStop(0, '#9ec3e6'); sky.addColorStop(1, '#d7e6ee');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, hz);
  ctx.fillStyle = '#566b3e'; ctx.fillRect(0, hz - 0.012 * H, W, 0.02 * H);
  ctx.fillStyle = COL.asphalt; ctx.fillRect(0, hz, W, H - hz);
  const groundLine = (pts, color, width, dash) => {
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = width; if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    let on = false;
    for (const p of pts) {
      const q = viewAngle(st, p);
      if (Math.abs(q.ang) > 100 || q.dist < 0.6) { on = false; continue; }
      const x = X(q.ang), y = Y(p.z || 0, q.dist);
      if (on) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      on = true;
    }
    ctx.stroke();
    ctx.restore();
  };
  const c0 = center(st);
  const line = (x, z = 0) => { const a = []; for (let y = c0.y - 30; y < c0.y + 60; y += 0.25) a.push({ x, y, z }); return a; };
  ctx.fillStyle = COL.walk;
  groundLine(line(0), COL.yellow, Math.max(2, 0.006 * W));
  groundLine(line(ROAD.left), COL.yellow, Math.max(2, 0.006 * W));
  groundLine(line(ROAD.parkLine), COL.white, Math.max(1.5, 0.004 * W));
  for (let y = Math.floor((c0.y - 30) / 8) * 8; y < c0.y + 60; y += 8) {
    const seg = []; for (let t = 0; t <= 3.5; t += 0.25) seg.push({ x: ROAD.center, y: y + t, z: 0 });
    groundLine(seg, COL.white, Math.max(1.5, 0.004 * W));
  }
  const cones = Wd.cones.filter(c => c.idx >= 0);
  const rope = []; cones.forEach((c, i) => { if (i) { const p = cones[i - 1]; for (let t = 0; t <= 1; t += 0.05) rope.push({ x: lerp(p.x, c.x, t), y: lerp(p.y, c.y, t), z: 0.55 - 0.25 * Math.sin(Math.PI * t) }); } });
  groundLine(rope, 'rgba(216,53,44,0.9)', Math.max(1, 0.003 * W));
  const knocked = new Set(opt.knocked || []);
  const drawn = Wd.cones.map(c => ({ c, q: viewAngle(st, c) })).filter(o => Math.abs(o.q.ang) < 100 && o.q.dist > 0.5).sort((a, b) => b.q.dist - a.q.dist);
  for (const { c, q } of drawn) {
    const x = X(q.ang), yb = Y(0, q.dist), yt = Y(0.7, q.dist), half = Math.atan2(0.18, q.dist) / DEG * k;
    if (knocked.has(c.idx)) { ctx.fillStyle = COL.cone; ctx.fillRect(x - half * 2, yb - half * 0.8, half * 4, half * 0.9); continue; }
    ctx.fillStyle = COL.cone;
    ctx.beginPath(); ctx.moveTo(x - half, yb); ctx.lineTo(x + half, yb); ctx.lineTo(x + half * 0.18, yt); ctx.lineTo(x - half * 0.18, yt); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fff';
    const m1 = lerp(yb, yt, 0.42), m2 = lerp(yb, yt, 0.62);
    ctx.beginPath(); ctx.moveTo(x - half * 0.68, m1); ctx.lineTo(x + half * 0.68, m1); ctx.lineTo(x + half * 0.52, m2); ctx.lineTo(x - half * 0.52, m2); ctx.closePath(); ctx.fill();
    if (opt.highlight === c.idx) {
      ctx.strokeStyle = COL.sight; ctx.lineWidth = Math.max(2.5, 0.008 * W);
      ctx.beginPath(); ctx.arc(x, (yb + yt) / 2, Math.max(14, (yb - yt) * 0.9), 0, Math.PI * 2); ctx.stroke();
    }
  }
  const dark = '#14161b';
  ctx.fillStyle = dark;
  ctx.fillRect(0, 0, W, H * 0.07);
  const pillar = (a0, a1, w0, w1) => {
    ctx.beginPath();
    ctx.moveTo(X(a1 - w1), 0); ctx.lineTo(X(a1 + w1), 0);
    ctx.lineTo(X(a0 + w0), H * 0.74); ctx.lineTo(X(a0 - w0), H * 0.74);
    ctx.closePath(); ctx.fill();
  };
  pillar(CAB.pillarL[0], CAB.pillarL[1], 3, 5);
  pillar(CAB.pillarR[0], CAB.pillarR[1], 3, 5);
  ctx.fillStyle = 'rgba(20,22,27,0.94)';
  ctx.fillRect(0, H * 0.6, X(CAB.pillarL[0] - 3), H);
  ctx.fillRect(X(CAB.pillarR[0] + 3), H * 0.6, W, H);
  ctx.fillStyle = dark;
  ctx.beginPath();
  ctx.moveTo(0, H * 0.78); ctx.quadraticCurveTo(W / 2, H * 0.66, W, H * 0.78); ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();
  const mirror = (a, y, w, h, side) => {
    const x = X(a);
    ctx.fillStyle = '#0c0d10';
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - w / 2, y - h / 2, w, h, h * 0.3) : ctx.rect(x - w / 2, y - h / 2, w, h); ctx.fill();
    ctx.fillStyle = '#8fa3b5';
    const ix = x - w / 2 + w * 0.08, iy = y - h / 2 + h * 0.12, iw = w * 0.84, ih = h * 0.76;
    ctx.fillRect(ix, iy, iw, ih);
    ctx.fillStyle = '#4a4e55';
    ctx.fillRect(ix, iy + ih * 0.55, iw, ih * 0.45);
    for (const c of Wd.cones) {
      if (knocked.has(c.idx)) continue;
      const q = viewAngle(st, c);
      const back = side < 0 ? q.ang < -100 : side > 0 ? q.ang > 100 : Math.abs(q.ang) > 150;
      if (!back || q.dist > 14) continue;
      const rel = side < 0 ? (-180 - q.ang) / -80 : side > 0 ? (180 - q.ang) / 80 : (q.ang > 0 ? 180 - q.ang : -180 - q.ang) / 60;
      const px = side === 0 ? ix + iw / 2 - rel * iw * 0.5 : side < 0 ? ix + iw * clamp(1 - rel, 0.05, 0.95) : ix + iw * clamp(rel, 0.05, 0.95);
      const sz = clamp(ih * 1.4 / q.dist, ih * 0.12, ih * 0.5);
      const py = iy + ih * 0.55 + clamp(ih * 0.9 / q.dist, 0, ih * 0.35);
      ctx.fillStyle = COL.cone;
      ctx.beginPath(); ctx.moveTo(px - sz * 0.35, py); ctx.lineTo(px + sz * 0.35, py); ctx.lineTo(px, py - sz); ctx.closePath(); ctx.fill();
      if (opt.highlight === c.idx) { ctx.strokeStyle = COL.sight; ctx.lineWidth = Math.max(2, 0.006 * W); ctx.beginPath(); ctx.arc(px, py - sz / 2, sz * 0.9, 0, Math.PI * 2); ctx.stroke(); }
    }
  };
  ctx.fillStyle = dark; ctx.fillRect(X(CAB.innerMirror) - 1.5, H * 0.07, 3, H * 0.05);
  mirror(CAB.innerMirror, H * 0.16, W * 0.15, H * 0.09, 0);
  mirror(CAB.mirrorL, H * 0.5, W * 0.1, H * 0.12, -1);
  mirror(CAB.mirrorR, H * 0.5, W * 0.1, H * 0.12, 1);
  const wx = X(0), wy = H * 0.98, wr = H * 0.3;
  ctx.save();
  ctx.translate(wx, wy); ctx.rotate((st.w || 0) * DEG);
  ctx.strokeStyle = '#2d3037'; ctx.lineWidth = H * 0.05;
  ctx.beginPath(); ctx.arc(0, 0, wr, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = COL.yellow; ctx.fillRect(-H * 0.012, -wr - H * 0.03, H * 0.024, H * 0.06);
  ctx.restore();
  if (opt.labels) {
    const dpr = opt.dpr || 1;
    pill(ctx, 'parante izq.', X(CAB.pillarL[0]), H * 0.66, { dpr, size: 12 });
    pill(ctx, 'parante der.', X(CAB.pillarR[0]), H * 0.66, { dpr, size: 12 });
    pill(ctx, 'espejo de adentro', X(CAB.innerMirror), H * 0.27, { dpr, size: 12 });
    pill(ctx, 'espejo izq.', X(CAB.mirrorL), H * 0.36, { dpr, size: 12 });
    pill(ctx, 'espejo der.', X(CAB.mirrorR), H * 0.36, { dpr, size: 12 });
  }
}

function wheelSvg(svg, w) {
  if (!svg.firstChild) {
    svg.innerHTML = '<g class="rot"><circle r="46" fill="none" stroke="#3a3e46" stroke-width="12"/><circle r="46" fill="none" stroke="#565b66" stroke-width="2"/><rect x="-44" y="-6" width="30" height="12" rx="4" fill="#3a3e46"/><rect x="14" y="-6" width="30" height="12" rx="4" fill="#3a3e46"/><rect x="-6" y="12" width="12" height="32" rx="4" fill="#3a3e46"/><circle r="16" fill="#434852"/><rect x="-4" y="-56" width="8" height="15" rx="2" fill="#ffcf1f"/></g><path class="arr" fill="none" stroke="#ffcf1f" stroke-width="5" stroke-linecap="round"/>';
  }
  svg.querySelector('.rot').setAttribute('transform', `rotate(${w})`);
  const arr = svg.querySelector('.arr');
  if (Math.abs(w) < 30) { arr.setAttribute('d', ''); return; }
  const a0 = -90 * DEG, a1 = (-90 + clamp(w, -300, 300) / 1.2) * DEG, R = 56;
  const sx = Math.cos(a0) * R, sy = Math.sin(a0) * R, ex = Math.cos(a1) * R, ey = Math.sin(a1) * R;
  const sweep = w > 0 ? 1 : 0;
  const hx = ex - Math.cos(a1 + (w > 0 ? 1 : -1) * Math.PI / 2) * 10, hy = ey - Math.sin(a1 + (w > 0 ? 1 : -1) * Math.PI / 2) * 10;
  arr.setAttribute('d', `M ${sx} ${sy} A ${R} ${R} 0 0 ${sweep} ${ex} ${ey} M ${ex} ${ey} L ${hx + Math.cos(a1) * 7} ${hy + Math.sin(a1) * 7} M ${ex} ${ey} L ${hx - Math.cos(a1) * 7} ${hy - Math.sin(a1) * 7}`);
}

function wheelWords(w) {
  if (Math.abs(w) < 20) return 'Volante al centro';
  if (Math.abs(w) >= 530) return `A tope a la ${w > 0 ? 'derecha' : 'izquierda'}`;
  return `Girando a la ${w > 0 ? 'derecha' : 'izquierda'}`;
}

const SL = G.slalom, EV = SL.events;
const evIdx = kind => EV.filter(e => e.kind === kind);
const SL_STEPS = (() => {
  const st = EV.find(e => e.kind === 'start'), fl = EV.filter(e => e.kind.startsWith('flip')), ce = EV.find(e => e.kind === 'center');
  return [
    { i: Math.max(0, st.i - 28), hl: 0, title: 'Acercate derecho y despacio', text: 'Venís por el carril de estacionamiento, <b>derecho y a paso de hombre</b>, con tu costado izquierdo a unos 70 cm de la línea de conos. Volante al centro. El cono 1 te va a quedar a la izquierda.' },
    { i: st.i, hl: 0, title: 'Cono 1 en la rueda trasera: a tope a la izquierda', text: 'Seguí derecho hasta que el cono 1 llega a la altura de tu <b>rueda trasera izquierda</b>: ya no lo ves por la ventanilla y aparece en el <b>espejo izquierdo</b>. Recién ahí, <b>volante a tope a la izquierda</b>. Si girás antes, la cola se lleva el cono.' },
    { i: fl[0].i, hl: 1, title: 'Cono 2 entre el espejo de adentro y el parante derecho', text: 'Con el volante a la izquierda el auto se va cruzando. Mirá el cono 2: cuando aparece <b>entre el espejo de adentro y el parante derecho</b>, girá <b>de tope a tope a la derecha</b> (tres vueltas, rápido).' },
    { i: fl[1].i, hl: 2, title: 'Cono 3 junto al parante izquierdo: a tope a la izquierda', text: 'Ahora vas hacia la derecha. Mirá el cono 3: cuando aparece <b>pegado al parante izquierdo, del lado de afuera</b> (entre el parante y el espejo de tu puerta), <b>de tope a tope a la izquierda</b>.' },
    { i: fl[2].i, hl: 3, title: 'Repetí: cono 4 entre el espejo y el parante derecho', text: 'Es lo mismo que con el cono 2: cuando el cono 4 aparece <b>entre el espejo de adentro y el parante derecho</b>, <b>a tope a la derecha</b>.' },
    { i: fl[3].i, hl: 4, title: 'Cono 5 junto al parante izquierdo', text: 'Igual que con el cono 3: cuando el cono 5 aparece <b>pegado al parante izquierdo</b>, <b>a tope a la izquierda</b>.' },
    { i: ce.i, hl: null, title: 'Auto derecho: volante al centro', text: 'Pasaste el último cono. Cuando el auto queda <b>derecho</b>, volvé el <b>volante al centro</b> y seguí despacio.' },
  ];
})();

function captionAt(i) {
  let cur = SL_STEPS[0];
  for (const s of SL_STEPS) if (i >= s.i) cur = s;
  return cur;
}
function highlightAt(i) {
  const st = EV.find(e => e.kind === 'start'), fl = EV.filter(e => e.kind.startsWith('flip'));
  if (i < st.i) return 0;
  for (let k = 0; k < fl.length; k++) if (i < fl[k].i) return fl[k].cone;
  return null;
}

function renderTop(cv, frames, i, opt = {}) {
  const { ctx, W, H, dpr } = sizeCanvas(cv);
  const st = frames[i];
  const v = opt.view ? opt.view(W, H, st) : slalomView(W, H, st, opt.span || 15);
  drawWorld(ctx, v, { knocked: st.k });
  if (opt.ghosts) for (const gi of opt.ghosts) drawCar(ctx, v, frames[gi], { ghost: 0.22 });
  drawPath(ctx, v, frames, opt.from || 0, i);
  if (opt.future) drawPath(ctx, v, frames, i, Math.min(frames.length - 1, i + opt.future), 'rgba(255,207,31,0.45)');
  const hl = opt.hl;
  if (hl !== null && hl !== undefined) { const c = Wd.cones.find(c => c.idx === hl); sightLine(ctx, v, st, c); ring(ctx, v, c.x, c.y, COL.sight); }
  if (opt.bad) ring(ctx, v, opt.bad.x, opt.bad.y, COL.bad, 0.7);
  drawCar(ctx, v, st, { eye: true });
  if (opt.labels) for (const l of opt.labels(v, st)) pill(ctx, l.t, l.x, l.y, { dpr, size: 12, color: l.c, align: l.a });
}

function renderCab(cv, st, opt = {}) {
  const { ctx, W, H, dpr } = sizeCanvas(cv);
  drawCabin(ctx, W, H, st, { ...opt, dpr });
}

function stepCard(container, n, step, frames, opt = {}) {
  const el = document.createElement('article');
  el.className = 'step' + (opt.bad ? ' bad' : '');
  el.innerHTML = `<div class="step-head"><div class="step-n">${opt.badge || n}</div><h3>${step.title}</h3></div>
    <div class="step-views">
      <div><div class="label">Desde arriba</div><canvas class="s-top" data-ratio="0.9"></canvas></div>
      ${opt.noCab ? '' : '<div><div class="label">Desde tu asiento</div><div class="step-cab"><canvas class="s-cab" data-ratio="0.5"></canvas><svg viewBox="-60 -60 120 120" class="wheel-ico"></svg></div></div>'}
    </div>
    <p class="step-text">${step.text}</p>`;
  container.appendChild(el);
  const draw = () => {
    renderTop(el.querySelector('.s-top'), frames, step.i, { hl: step.hl, ghosts: step.ghosts, from: step.from || 0, bad: step.bad, view: opt.view, span: opt.span, future: step.future, labels: step.labels });
    if (!opt.noCab) {
      renderCab(el.querySelector('.s-cab'), frames[step.i], { highlight: step.hl, knocked: frames[step.i].k });
      wheelSvg(el.querySelector('.wheel-ico'), step.wheel ?? frames[step.i].w);
    }
  };
  return draw;
}

const drawers = [];

(function slalomSteps() {
  const box = document.getElementById('slalomSteps');
  SL_STEPS.forEach((s, n) => {
    const target = n >= 1 && n <= 5 ? (n === 1 ? -540 : n % 2 === 0 ? 540 : -540) : s.i === EV.find(e => e.kind === 'center').i ? 0 : 0;
    drawers.push(stepCard(box, n + 1, { ...s, wheel: target, future: n === 0 ? 0 : 0 }, SL.frames));
  });
})();

(function errorSteps() {
  const box = document.getElementById('errSteps');
  const E = G.early, L = G.late;
  const ef = E.events.find(e => e.kind === 'fault'), lf = L.events.find(e => e.kind === 'fault');
  const es = E.events.find(e => e.kind === 'start');
  const c1 = Wd.cones.find(c => c.idx === 0);
  drawers.push(stepCard(box, 1, { i: es.i, hl: 0, title: 'Girar antes de tiempo', text: 'Acá el volante se giró con el cono 1 todavía <b>adelante de tu hombro</b>. Las ruedas de atrás cortan camino por adentro de la curva y la cola se lleva el cono. <b>Esperá a que el cono llegue a la rueda trasera</b>.' }, E.frames, { bad: true, badge: '✕' }));
  drawers.push(stepCard(box, 2, { i: ef.i, hl: null, bad: c1, title: 'Resultado: cono 1 tirado', text: 'El momento del golpe: la parte de atrás del auto pisa el cono 1.' }, E.frames, { bad: true, badge: '✕', noCab: true }));
  const lst = L.frames[lf.i];
  const corner = [[0, 1], [C.wheelbase, 1], [0, -1], [C.wheelbase, -1]].map(([a, sd]) => carPt(lst, a, sd * 0.87)).sort((p, q) => q.x - p.x)[0];
  drawers.push(stepCard(box, 3, { i: lf.i, hl: null, bad: corner, from: L.events.find(e => e.kind === 'start').i - 20, title: 'Cambiar el volante tarde', text: 'Acá se cambió a la izquierda recién cuando el cono 3 ya estaba <b>bien a la izquierda, lejos del parante</b>. El auto siguió yéndose a la derecha y las ruedas llegaron al cordón. <b>Cambiá apenas el cono aparece pegado al parante izquierdo.</b>' }, L.frames, { bad: true, badge: '✕', noCab: true }));
  const fast = document.createElement('article');
  fast.className = 'step bad';
  fast.innerHTML = '<div class="step-head"><div class="step-n">✕</div><h3>Ir rápido</h3></div><p class="step-text">Con el auto caminando solo (sin freno) va a unos 6 km/h, y no te da el tiempo para girar el volante de tope a tope entre cono y cono. <b>Apoyá el pie en el freno</b> hasta ir a paso de hombre; si hace falta, casi parado.</p>';
  box.appendChild(fast);
})();

(function parkSteps() {
  const box = document.getElementById('parkSteps');
  const P = G.park, ev = k => P.events.find(e => e.kind === k).i;
  const bay = Wd.bays[1];
  const view = (W, H) => { const s = Math.min(W / 9.5, H / 8.2); return makeView(W, H, -2.6, (bay.y0 + bay.y1) / 2 + 0.8, s); };
  const labels = (v) => {
    const out = [];
    const [x2, y2] = v.T(-2.05, bay.y1); out.push({ t: 'valla entre 2 y 3 →', x: x2, y: y2, c: '#fff', a: 'right' });
    const [x1, y1] = v.T(-2.05, bay.y0); out.push({ t: 'valla de atrás →', x: x1, y: y1, c: '#fff', a: 'right' });
    return out;
  };
  const steps = [
    { i: ev('stop'), title: 'Posición de arranque', text: 'Pasá el puesto 2 en D con tu costado derecho a <b>medio metro de las puntas de las vallas</b>. Frená cuando tu <b>paragolpes trasero quede unos 40 cm pasando la valla</b> que separa el puesto 2 del 3.', wheel: 0 },
    { i: ev('m1b'), from: ev('m1a'), title: 'Maniobra 1: R, a tope a la derecha hasta 45°', text: 'Poné <b>R</b>, <b>volante a tope a la derecha</b> y retrocedé a paso de hombre. Cuando el auto quede <b>a unos 45°</b> (la trompa apuntando en diagonal al medio de la calle), seguí con el paso siguiente.', wheel: 540 },
    { i: ev('m2'), from: ev('m1b'), title: 'Maniobra 1 (sigue): a tope a la izquierda', text: 'Sin cambiar de marcha, <b>volante a tope a la izquierda</b>. Seguí retrocediendo hasta que la cola quede a <b>unos 25 cm de la valla de atrás</b> (en la cámara, la valla toca la línea roja; el sensor pita casi seguido). Frená.', wheel: -540 },
    { i: ev('m3'), from: ev('m2'), title: 'Maniobra 2: D, a tope a la derecha', text: 'Poné <b>D</b>, <b>volante a tope a la derecha</b> y avanzá muy despacio hasta que el auto quede <b>derecho</b>. Frená antes de llegar a la valla de adelante.', wheel: 540 },
    { i: ev('done'), from: ev('m3'), title: 'Maniobra 3: R, a tope a la izquierda', text: 'Poné <b>R</b>, <b>volante a tope a la izquierda</b> y retrocedé hasta quedar derecho y pegado al cordón. <b>Volante al centro, freno y P.</b>', wheel: -540 },
  ];
  steps.forEach((s, n) => {
    const el = document.createElement('article');
    el.className = 'step';
    el.innerHTML = `<div class="step-head"><div class="step-n">${n + 1}</div><h3>${s.title}</h3></div><div class="step-cab"><canvas class="s-top" data-ratio="0.85"></canvas><svg viewBox="-60 -60 120 120" class="wheel-ico"></svg></div><p class="step-text">${s.text}</p>`;
    box.appendChild(el);
    drawers.push(() => {
      const cv = el.querySelector('.s-top');
      const { ctx, W, H, dpr } = sizeCanvas(cv);
      const v = view(W, H);
      drawWorld(ctx, v, {});
      if (s.from !== undefined) drawCar(ctx, v, P.frames[s.from], { ghost: 0.25 });
      drawPath(ctx, v, P.frames, s.from ?? 0, s.i);
      drawCar(ctx, v, P.frames[s.i]);
      for (const l of labels(v)) pill(ctx, l.t, l.x, l.y, { dpr, size: 11, color: l.c, align: l.a });
      wheelSvg(el.querySelector('.wheel-ico'), s.wheel);
    });
  });
})();

(function figures() {
  document.querySelectorAll('canvas[data-scene]').forEach(cv => {
    const scene = cv.dataset.scene;
    drawers.push(() => {
      const { ctx, W, H, dpr } = sizeCanvas(cv);
      if (scene === 'map') drawMap(ctx, W, H, dpr);
      if (scene === 'parts') drawParts(ctx, W, H, dpr);
      if (scene === 'cabin') {
        const st = { x: -4.5, y: -2, h: 0, w: 0 };
        drawCabin(ctx, W, H, st, { labels: true, dpr });
      }
    });
  });
})();

function drawMap(ctx, W, H, dpr) {
  const ya = Wd.REV_LINE - 8, yb = Wd.bays[2].y1 + 6;
  const sx = W / (yb - ya), sy = H / 13;
  const T = (x, y) => [(y - ya) * sx, H * 0.5 + (x + 4.6) * sy];
  ctx.fillStyle = COL.grass; ctx.fillRect(0, 0, W, H);
  const band = (xa, xb, fill) => { const [, a] = T(xa, 0), [, b] = T(xb, 0); ctx.fillStyle = fill; ctx.fillRect(0, Math.min(a, b), W, Math.abs(b - a)); };
  band(0, 2.2, COL.walk);
  band(ROAD.left, 0, COL.asphalt);
  band(-0.12, 0, COL.yellow); band(ROAD.left, ROAD.left + 0.12, COL.yellow);
  band(ROAD.parkLine - 0.05, ROAD.parkLine + 0.05, COL.white);
  for (let y = Math.ceil(ya / 8) * 8; y < yb; y += 8) { const [a, cy] = T(ROAD.center, y), [b] = T(ROAD.center, y + 3.5); ctx.fillStyle = COL.white; ctx.fillRect(a, cy - 1, b - a, 2); }
  for (const b of Wd.bollards) { const [x, y] = T(b.x, b.y); ctx.fillStyle = COL.yellow; ctx.beginPath(); ctx.arc(x, y, 2.5 * dpr, 0, Math.PI * 2); ctx.fill(); }
  for (const b of Wd.blocks) { const [x0, y0] = T(b.cx - b.hx, b.cy - b.hy), [x1, y1] = T(b.cx + b.hx, b.cy + b.hy); ctx.fillStyle = b.red ? '#d6332c' : '#eee'; ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.max(2, Math.abs(x1 - x0)), Math.abs(y1 - y0)); }
  for (const c of Wd.cones) { const [x, y] = T(c.x, c.y); ctx.fillStyle = COL.cone; ctx.beginPath(); ctx.arc(x, y, 4 * dpr, 0, Math.PI * 2); ctx.fill(); }
  for (const f of Wd.fences) { const [x, y0] = T(f.cx - f.hx, f.cy), [, y1] = T(f.cx + f.hx, f.cy); ctx.fillStyle = '#d8dbe0'; ctx.fillRect(x - 1.5 * dpr, Math.min(y0, y1), 3 * dpr, Math.abs(y1 - y0)); }
  const [r0x, r0y] = T(-1.2, 0), [r1x] = T(-1.2, Wd.REV_LINE);
  const arrow = (x0, y0, x1, y1, color) => {
    ctx.strokeStyle = color; ctx.lineWidth = 3 * dpr; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    const a = Math.atan2(y1 - y0, x1 - x0); ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1 - Math.cos(a - 0.4) * 10 * dpr, y1 - Math.sin(a - 0.4) * 10 * dpr); ctx.lineTo(x1 - Math.cos(a + 0.4) * 10 * dpr, y1 - Math.sin(a + 0.4) * 10 * dpr); ctx.closePath(); ctx.fill();
  };
  arrow(r0x, r0y, r1x, r0y, '#fff');
  const [sxs, sys] = T(-4.5, Wd.REV_LINE + 4), [s2x] = T(-4.5, Wd.cones[0].y - 3);
  ctx.setLineDash([6 * dpr, 5 * dpr]); arrow(sxs, r0y, s2x, sys, 'rgba(255,255,255,0.6)'); ctx.setLineDash([]);
  const [p1x, p1y] = T(-1.1, (Wd.bays[1].y0 + Wd.bays[1].y1) / 2);
  ctx.strokeStyle = COL.sight; ctx.lineWidth = 3 * dpr; ctx.strokeRect(p1x - 14 * dpr, p1y - 9 * dpr, 28 * dpr, 18 * dpr);
  const [l1x] = T(0, Wd.REV_LINE / 2), [l2x] = T(0, (Wd.cones[0].y + Wd.cones[4].y) / 2), [l3x] = T(0, (Wd.bays[1].y0 + Wd.bays[1].y1) / 2);
  pill(ctx, '1 · Marcha atrás 50 m', l1x, H * 0.92, { dpr, size: 13 });
  pill(ctx, '2 · Slalom: 5 conos cada 6,4 m', l2x, H * 0.08, { dpr, size: 13 });
  pill(ctx, '3 · Puesto 2', l3x, H * 0.92, { dpr, size: 13, color: COL.sight });
  pill(ctx, 'avance →', W - 4 * dpr, H * 0.5, { dpr, size: 12, align: 'right', bg: 'rgba(12,13,16,0.6)' });
}

function drawParts(ctx, W, H, dpr) {
  ctx.fillStyle = COL.asphalt; ctx.fillRect(0, 0, W, H);
  const s = Math.min(W / 5.2, H / 4.9);
  const st = { x: 0, y: C.wheelbase / 2, h: 0, w: 0 };
  const v = makeView(W, H, 0, (C.wheelbase / 2 + (-C.rearOH + C.wheelbase + frontOH) / 2) / 2 + 0.3, s);
  drawCar(ctx, v, st, { eye: true });
  const pt = (lf, lr) => { const p = carPt(st, lf, lr); return v.T(p.x, p.y); };
  const lab = (lf, lr, text, side, fy, color = '#fff') => {
    const [x, y] = pt(lf, lr);
    const ty = H * fy;
    ctx.font = `700 ${13 * dpr}px Barlow, sans-serif`;
    const tw = ctx.measureText(text).width + 12 * dpr;
    const tx = side < 0 ? 6 * dpr : W - 6 * dpr;
    const ex = side < 0 ? tx + tw : tx - tw;
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ex, ty); ctx.stroke();
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, 3.5 * dpr, 0, Math.PI * 2); ctx.fill();
    pill(ctx, text, tx, ty, { dpr, size: 13, align: side < 0 ? 'left' : 'right', color });
  };
  lab(2.3, 0, 'espejo de adentro', -1, 0.05);
  lab(2.3, -0.7, 'parante izquierdo', -1, 0.15);
  lab(2.06, -C.width / 2 - 0.12, 'espejo izquierdo', -1, 0.27);
  lab(EYE.lf, EYE.lr, 'vos: tus ojos y tu hombro', -1, 0.42, COL.sight);
  lab(0, -0.76, 'rueda trasera izq.', -1, 0.66);
  lab(C.wheelbase + frontOH - 0.05, 0.3, 'trompa (adelante)', 1, 0.05);
  lab(2.3, 0.7, 'parante derecho', 1, 0.15);
  lab(2.06, C.width / 2 + 0.12, 'espejo derecho', 1, 0.27);
  lab(-C.rearOH + 0.05, 0.3, 'cola (atrás)', 1, 0.9);
}

(function player() {
  const root = document.getElementById('player');
  const top = root.querySelector('.pl-top'), cab = root.querySelector('.pl-cab');
  const cap = root.querySelector('.pl-cap'), seek = root.querySelector('.pl-seek');
  const play = root.querySelector('.pl-play'), speedBtn = root.querySelector('.pl-speed');
  const wsvg = root.querySelector('.pl-wheel'), wtext = root.querySelector('.pl-wtext');
  const chips = root.querySelector('.pl-chips');
  const F = SL.frames, N = F.length - 1, first = Math.max(0, SL_STEPS[0].i - 10), last = Math.min(N, EV.find(e => e.kind === 'center').i + 25);
  let t = first, playing = false, speed = 2, lastTs = 0, pauseUntil = 0;
  const speeds = [1, 2, 4];
  SL_STEPS.forEach((s, n) => {
    const b = document.createElement('button');
    b.textContent = n === 0 ? 'Inicio' : n === SL_STEPS.length - 1 ? 'Final' : `Paso ${n + 1}`;
    b.addEventListener('click', () => { t = s.i; playing = false; draw(); });
    chips.appendChild(b);
  });
  const draw = () => {
    const i = Math.round(t), st = F[i];
    const s = captionAt(i), hl = highlightAt(i);
    renderTop(top, F, i, { hl, ghosts: [], from: first, span: 13 });
    renderCab(cab, st, { highlight: hl, knocked: st.k });
    wheelSvg(wsvg, st.w);
    wtext.textContent = wheelWords(st.w);
    const n = SL_STEPS.indexOf(s);
    cap.innerHTML = `<b>Paso ${n + 1}.</b> ${s.text}`;
    seek.value = Math.round((t - first) / (last - first) * 1000);
    play.textContent = playing ? '❚❚' : '▶';
    [...chips.children].forEach((c, k) => c.classList.toggle('on', k === n));
  };
  const tick = ts => {
    const dt = lastTs ? Math.min(0.1, (ts - lastTs) / 1000) : 0;
    lastTs = ts;
    if (playing && ts > pauseUntil) {
      const before = Math.round(t);
      t += dt * 10 * speed;
      const hit = SL_STEPS.find(s => s.i > before && s.i <= Math.round(t));
      if (hit) { t = hit.i; pauseUntil = ts + 1600; }
      if (t >= last) { t = last; playing = false; }
      draw();
    }
    requestAnimationFrame(tick);
  };
  play.addEventListener('click', () => { if (t >= last) t = first; playing = !playing; pauseUntil = 0; draw(); });
  speedBtn.addEventListener('click', () => { speed = speeds[(speeds.indexOf(speed) + 1) % speeds.length]; speedBtn.textContent = `${speed / 2}×`.replace('0.5×', '½×'); });
  speedBtn.textContent = '1×';
  seek.addEventListener('input', () => { playing = false; t = first + seek.value / 1000 * (last - first); draw(); });
  drawers.push(draw);
  requestAnimationFrame(tick);
})();

document.querySelectorAll('.wheels .wheel-ico').forEach(svg => wheelSvg(svg, Number(svg.dataset.w)));

let rz = null;
const drawAll = () => drawers.forEach(d => { try { d(); } catch (e) { console.error(e); } });
window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(drawAll, 120); });
if (document.fonts && document.fonts.ready) document.fonts.ready.then(drawAll);
drawAll();
