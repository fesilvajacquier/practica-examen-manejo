'use strict';

const DEG = Math.PI / 180;
const CAR = { length: 4.055, width: 1.745, wheelbase: 2.54, rearOH: 0.66, track: 1.52, tireW: 0.21, tireL: 0.64, maxSteer: 35 * DEG, wheelMax: 540 };
CAR.frontOH = CAR.length - CAR.wheelbase - CAR.rearOH;
CAR.tireOut = CAR.track / 2 + CAR.tireW / 2;
CAR.hw = CAR.width / 2;
const ROAD = { right: 0, left: -9.8, center: -6.5, parkLine: -3.5 };
ROAD.mid = (ROAD.left + ROAD.right) / 2;
const BOLLARD_R = 0.1;
const BOLLARD_YS = [-45, -37, -29, -21, -13, -5];
const SLALOM = { y0: 7.8, gap: 6.4, n: 5, x: ROAD.parkLine };
SLALOM.end = SLALOM.y0 + (SLALOM.n - 1) * SLALOM.gap;
const REV_LINE = -50;
const PARK_Y0 = 54;
const BAY_DEPTH = 2.3;
const BAY_LEN = CAR.length + 1;
const MAX_MANIOBRAS = 3;
const CONE_R = 0.18;
const STEP = 1 / 120;
const START_X = -(0.3 + CAR.tireOut);

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fwd = h => ({ x: Math.sin(h), y: Math.cos(h) });
const rgt = h => ({ x: Math.cos(h), y: -Math.sin(h) });
const dot = (a, b) => a.x * b.x + a.y * b.y;
const $ = s => document.querySelector(s);
const cm = m => `${Math.max(0, Math.round(m * 100))} cm`;

function loadJSON(key, defaults) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v && typeof v === 'object' ? { ...defaults, ...v } : { ...defaults };
  } catch (e) {
    return { ...defaults };
  }
}
function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* ignore */ }
}
const settings = loadJSON('vl208-settings', { aids: true, view: 'fixed', rear: 'auto', sound: true });
const stats = loadJSON('vl208-stats', {});

const car = { x: START_X, y: 0, h: 0, v: 0, wheel: 0, delta: 0, gear: 'P' };
const input = { gasP: 0, brakeP: 0, gasK: 0, brakeK: 0, gas: 0, brake: 0, keys: {}, centering: false };

function carPoint(lf, lr, s = car) {
  const f = fwd(s.h), r = rgt(s.h);
  return { x: s.x + f.x * lf + r.x * lr, y: s.y + f.y * lf + r.y * lr };
}
const carCenter = (s = car) => carPoint(CAR.length / 2 - CAR.rearOH, 0, s);
const carObb = (s = car) => ({ c: carCenter(s), u: [rgt(s.h), fwd(s.h)], h: [CAR.hw, CAR.length / 2] });
function carCorners(s = car) {
  const a = -CAR.rearOH, b = CAR.wheelbase + CAR.frontOH;
  return [carPoint(a, -CAR.hw, s), carPoint(a, CAR.hw, s), carPoint(b, CAR.hw, s), carPoint(b, -CAR.hw, s)];
}
function tirePoints(s = car) {
  const pts = [];
  for (const a of [0, CAR.wheelbase]) for (const d of [-CAR.tireL / 2, CAR.tireL / 2]) for (const side of [-CAR.tireOut, CAR.tireOut]) pts.push(carPoint(a + d, side, s));
  return pts;
}
function curbGaps() {
  const g = a => Math.min(ROAD.right - carPoint(a - CAR.tireL / 2, CAR.tireOut).x, ROAD.right - carPoint(a + CAR.tireL / 2, CAR.tireOut).x);
  return { rear: g(0), front: g(CAR.wheelbase) };
}
const rearY = () => carPoint(-CAR.rearOH, 0).y;

const boxObb = o => ({ c: { x: o.cx, y: o.cy }, u: [{ x: 1, y: 0 }, { x: 0, y: 1 }], h: [o.hx, o.hy] });
function obbOverlap(A, B) {
  const d = { x: B.c.x - A.c.x, y: B.c.y - A.c.y };
  for (const ax of [...A.u, ...B.u]) {
    const ra = A.h[0] * Math.abs(dot(A.u[0], ax)) + A.h[1] * Math.abs(dot(A.u[1], ax));
    const rb = B.h[0] * Math.abs(dot(B.u[0], ax)) + B.h[1] * Math.abs(dot(B.u[1], ax));
    if (Math.abs(dot(d, ax)) > ra + rb) return false;
  }
  return true;
}
function closestOnObb(p, O) {
  const d = { x: p.x - O.c.x, y: p.y - O.c.y };
  const q = { x: O.c.x, y: O.c.y };
  for (let i = 0; i < 2; i++) {
    const t = clamp(dot(d, O.u[i]), -O.h[i], O.h[i]);
    q.x += O.u[i].x * t;
    q.y += O.u[i].y * t;
  }
  return q;
}

let course;
function mkCone(x, y, idx) {
  return { id: idx < 0 ? 'coneM' : 'cone' + idx, x, y, x0: x, y0: y, vx: 0, vy: 0, rot: 0, spin: 0, knocked: false, idx };
}
function buildCourse() {
  const L = BAY_LEN;
  const cones = [];
  for (let i = 0; i < SLALOM.n; i++) cones.push(mkCone(SLALOM.x, SLALOM.y0 + i * SLALOM.gap, i));
  cones.push(mkCone(START_X, REV_LINE - 3.6, -1));
  const blocks = [ROAD.parkLine - 0.3, ROAD.parkLine - 1.15, ROAD.parkLine - 2].map((x, i) => ({ id: 'block' + i, cx: x, cy: 1.5, hx: 0.41, hy: 0.27, red: i === 1 }));
  const fences = [0, 1, 2, 3].map(k => ({ id: 'fence' + k, cx: -1.05, cy: PARK_Y0 + k * L, hx: 0.85, hy: 0.035 }));
  const bays = [0, 1, 2].map(k => ({ n: k + 1, y0: PARK_Y0 + k * L, y1: PARK_Y0 + (k + 1) * L }));
  const bollards = BOLLARD_YS.map((y, i) => ({ id: 'bollard' + i, x: ROAD.parkLine, y, wobble: 0 }));
  course = { cones, blocks, fences, bays, bollards, L };
}

const trees = [];
(function plantTrees() {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let y = -80; y < 140; y += 6.5 + rnd() * 3) {
    if (!(y > -9.5 && y < 2.5) && !(y > PARK_Y0 - 1 && y < PARK_Y0 + 15)) trees.push({ x: 3.3 + rnd() * 1.5, y, r: 2 + rnd() * 1.2, t: rnd() });
    trees.push({ x: ROAD.left - 1.6 + rnd() * 0.4, y: y + 2, r: 1.3 + rnd() * 0.6, t: rnd() });
  }
})();

const game = { mode: null, stage: 0, st: {}, running: false, paused: true, done: false, log: [], faultKeys: new Set(), contacts: {}, clock: 0, results: [] };
const fx = { hitstop: 0, flash: 0, flashKind: '', flashPt: null, flashObj: null, shake: 0, punch: 0, glow: 0, particles: [], popups: [], tracks: [], odo: 0, beepT: 0, sensor: Infinity };
const cam = { x: START_X, y: 0, a: 0, zoom: 1, split: 0 };

let actx = null;
function audio() {
  if (!settings.sound) return null;
  if (!actx) {
    try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; }
  }
  if (actx.state === 'suspended') actx.resume();
  return actx;
}
function tone(freq, dur, type = 'sine', vol = 0.15, slideTo = null, delay = 0) {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + delay;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}
function noise(dur, vol, cutoff) {
  const a = audio();
  if (!a) return;
  const len = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
  const src = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
  src.buffer = buf;
  f.type = 'lowpass';
  f.frequency.value = cutoff;
  g.gain.value = vol;
  src.connect(f).connect(g).connect(a.destination);
  src.start();
}
const sfx = {
  thump() { noise(0.25, 0.9, 380); tone(85, 0.22, 'sine', 0.5, 38); },
  cone() { noise(0.14, 0.6, 2600); tone(420, 0.1, 'triangle', 0.25, 160); },
  ding() { tone(1046, 0.1, 'sine', 0.12); tone(1568, 0.22, 'sine', 0.12, null, 0.07); },
  click() { tone(240, 0.04, 'square', 0.05); },
  buzz() { tone(140, 0.25, 'square', 0.06, 110); },
  win() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, 'triangle', 0.14, null, i * 0.08)); },
  meh() { tone(392, 0.2, 'triangle', 0.12); tone(311, 0.35, 'triangle', 0.12, null, 0.16); },
  beep() { tone(2050, 0.07, 'sine', 0.06); },
};
const vibrate = p => { try { navigator.vibrate && navigator.vibrate(p); } catch (e) { /* ignore */ } };

const FAULT_TEXT = { curb: 'Tocaste el cordón', fence: 'Chocaste una valla', block: 'Chocaste los bidones', bollard: 'Tocaste un palito de la línea blanca' };
const POP_TEXT = { curb: '¡CORDÓN!', fence: '¡VALLA!', block: '¡BIDONES!', cone: '¡CONO!', bollard: '¡PALITO!' };

function addFault(key, msg, type, hit) {
  const k = game.stage + ':' + key;
  if (game.faultKeys.has(k)) return;
  game.faultKeys.add(k);
  game.log.push({ stage: game.stage, msg, type });
  if (type === 'grave' && game.running && !game.finishing && !replay.pending) queueReplay(key, msg, hit);
  if (type === 'grave') {
    const pill = $('#faultPill');
    pill.classList.remove('bump');
    void pill.offsetWidth;
    pill.classList.add('bump');
    toast(msg);
  }
  updateFaultPill();
}
function updateFaultPill() {
  const n = game.log.filter(e => e.type === 'grave').length;
  const pill = $('#faultPill');
  pill.textContent = n === 1 ? '1 falta' : `${n} faltas`;
  pill.classList.toggle('bad', n > 0);
}

function impact(kind, x, y, speed) {
  const big = kind !== 'cone' && kind !== 'bollard';
  const k = 0.65 + Math.min(speed, 3) / 3 * 0.35;
  fx.hitstop = (big ? 0.17 : 0.11) * k + 0.03;
  fx.flash = 3;
  fx.flashKind = kind;
  fx.flashPt = { x, y };
  fx.shake = (big ? 18 : 11) * k;
  fx.punch = (big ? 0.09 : 0.06) * k;
  vibrate(big ? 45 : 25);
  if (big) sfx.thump(); else sfx.cone();
  const n = big ? 16 : 12;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, s = 1 + Math.random() * 3;
    fx.particles.push({
      x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.5 + Math.random() * 0.4, max: 0.9,
      size: 0.05 + Math.random() * 0.08,
      color: kind === 'cone' || kind === 'bollard' ? (Math.random() < 0.6 ? '#ff6a1f' : '#ffffff') : kind === 'curb' ? '#d8c9a0' : '#e8e8e8',
    });
  }
  popup(POP_TEXT[kind], x, y, '#ff5252');
}

function popup(text, x, y, color) {
  fx.popups.push({ text, x, y, t: 0, color });
}

function registerContact(hit, speed) {
  const last = game.contacts[hit.id];
  game.contacts[hit.id] = game.clock;
  if (last === undefined || game.clock - last > 1.5) {
    impact(hit.kind, hit.x, hit.y, speed);
    addFault(hit.id, FAULT_TEXT[hit.kind], 'grave', hit);
  }
}

function staticHit() {
  const ob = carObb();
  for (const o of course.blocks.concat(course.fences)) {
    const B = boxObb(o);
    if (obbOverlap(ob, B)) {
      const q = closestOnObb(ob.c, B);
      return { id: o.id, kind: o.id.startsWith('fence') ? 'fence' : 'block', x: q.x, y: q.y, obj: o };
    }
  }
  for (const p of tirePoints()) {
    if (p.x > ROAD.right) return { id: 'curbR', kind: 'curb', x: ROAD.right, y: p.y };
    if (p.x < ROAD.left) return { id: 'curbL', kind: 'curb', x: ROAD.left, y: p.y };
  }
  return null;
}

function coneHits() {
  const ob = carObb();
  for (const c of course.cones) {
    if (c.knocked) continue;
    const q = closestOnObb(c, ob);
    let dx = c.x - q.x, dy = c.y - q.y, d = Math.hypot(dx, dy);
    if (d >= CONE_R) continue;
    if (d < 1e-4) { dx = c.x - ob.c.x; dy = c.y - ob.c.y; d = Math.hypot(dx, dy) || 1; }
    const nx = dx / d, ny = dy / d, f = fwd(car.h), sp = Math.abs(car.v);
    c.knocked = true;
    c.vx = f.x * car.v * 1.2 + nx * (0.8 + sp * 0.7);
    c.vy = f.y * car.v * 1.2 + ny * (0.8 + sp * 0.7);
    c.rot = Math.atan2(ny, nx);
    c.spin = (Math.random() - 0.5) * 14;
    car.v *= 0.75;
    impact('cone', c.x, c.y, sp);
    fx.flashObj = c;
    addFault(c.id, c.idx < 0 ? 'Tiraste el cono del final de la reversa' : `Tiraste el cono ${c.idx + 1}`, 'grave', { kind: 'cone', x: c.x0, y: c.y0, cone: c });
  }
}

function bollardHits() {
  const ob = carObb();
  for (const b of course.bollards) {
    const q = closestOnObb(b, ob);
    if (Math.hypot(b.x - q.x, b.y - q.y) >= BOLLARD_R) continue;
    b.wobble = 1;
    fx.flashObj = b;
    registerContact({ id: b.id, kind: 'bollard', x: b.x, y: b.y }, Math.abs(car.v));
  }
}

const dirOf = g => (g === 'D' ? 1 : g === 'R' ? -1 : 0);

function physicsStep(dt) {
  game.clock += dt;
  record();
  const prev = { x: car.x, y: car.y, h: car.h };
  car.delta = car.wheel / CAR.wheelMax * CAR.maxSteer;
  if (car.gear === 'P') {
    car.v = 0;
  } else {
    const dir = dirOf(car.gear);
    let a = -0.12 * car.v;
    if (dir) {
      const sv = car.v * dir;
      const creep = dir > 0 ? 1.6 : 1.15, vmax = dir > 0 ? 8.5 : 2.8;
      let drive = sv < creep ? Math.min(2.4, 2.2 * (creep - sv)) : 0;
      drive += input.gas * 2.8 * Math.max(0, 1 - sv / vmax);
      a += drive * dir;
    }
    let v = car.v + a * dt;
    const b = input.brake * 7.5 * dt;
    v = Math.abs(v) <= b ? 0 : v - Math.sign(v) * b;
    car.v = v;
  }
  if (car.v === 0) return;
  car.h += car.v / CAR.wheelbase * Math.tan(car.delta) * dt;
  const f = fwd(car.h);
  car.x += f.x * car.v * dt;
  car.y += f.y * car.v * dt;

  const hit = staticHit();
  if (hit) {
    const speed = Math.abs(car.v);
    car.x = prev.x; car.y = prev.y; car.h = prev.h; car.v = 0;
    fx.flashObj = hit.obj || hit.kind;
    hit.speed = speed;
    registerContact(hit, speed);
    return;
  }
  coneHits();
  bollardHits();

  fx.odo += Math.abs(car.v) * dt;
  if (fx.odo > 0.22) {
    fx.odo = 0;
    fx.tracks.push([carPoint(0, -CAR.tireOut + 0.1), carPoint(0, CAR.tireOut - 0.1)]);
    if (fx.tracks.length > 900) fx.tracks.shift();
  }
}

const rec = [];
let recTick = 0;
function record() {
  if (++recTick % 2) return;
  rec.push({ t: game.clock, x: car.x, y: car.y, h: car.h, v: car.v, wheel: car.wheel, gear: car.gear, cones: course.cones.map(c => [c.x, c.y, c.rot, c.knocked]) });
  while (rec.length && rec[0].t < game.clock - 6) rec.shift();
}

const replay = { on: false, pending: null, frames: [], t: 0, dur: 0, speed: 0.3, real: null, info: null, end: 0 };
const REPLAY_SECS = 3.5;

function queueReplay(key, msg, hit) {
  replay.pending = { key, msg, hit, stage: game.stage, ctx: faultContext(hit) };
}

function faultContext(hit) {
  const f = fwd(car.h), r = rgt(car.h);
  const sp = hit && hit.speed !== undefined ? hit.speed : Math.abs(car.v);
  const ctx = { wheel: car.wheel, v: car.v, gear: car.gear, kmh: Math.max(1, Math.round(sp * 3.6)) };
  if (hit) {
    const d = { x: hit.x - car.x, y: hit.y - car.y };
    ctx.lf = dot(d, f);
    ctx.lr = dot(d, r);
    const front = CAR.wheelbase + CAR.frontOH;
    ctx.zone = ctx.lf > front - 0.55 ? 'front' : ctx.lf < -CAR.rearOH + 0.55 ? 'rear' : ctx.lf > CAR.wheelbase * 0.55 ? 'sidefront' : 'siderear';
    ctx.side = ctx.lr > 0 ? 'derecho' : 'izquierdo';
  }
  return ctx;
}

const ZONE_TEXT = { front: 'la trompa', rear: 'la cola', sidefront: 'el costado delantero', siderear: 'el costado trasero' };

function wheelPhrase(w) {
  if (Math.abs(w) < 25) return 'el volante al centro';
  const t = wheelText(w).toLowerCase();
  return t.startsWith('a tope') ? `el volante ${t}` : `el volante a ${t}`;
}

function faultTip(p) {
  const { key, stage, ctx, hit } = p;
  const kind = hit ? hit.kind : key;
  const where = ctx.zone ? `Lo tocaste con ${ZONE_TEXT[ctx.zone]}${ctx.zone.startsWith('side') ? ` ${ctx.side}` : ''}, con ${wheelPhrase(ctx.wheel)}, a ${ctx.kmh} km/h.` : `Ibas con ${wheelPhrase(ctx.wheel)}, a ${ctx.kmh} km/h.`;
  let tip;
  if (stage === 0) {
    if (kind === 'curb') {
      tip = ctx.wheel > 25
        ? 'En reversa, volante a la derecha lleva la cola hacia el cordón. Si lo dejás girado, el auto se sigue cerrando. Corregí con poquito (⅛ de vuelta) y volvé al centro enseguida.'
        : 'El auto ya venía en ángulo hacia el cordón. Corregí antes: apenas en la cámara la línea del cordón se mete adentro de la guía derecha, ⅛ de vuelta a la izquierda y volvé al centro.';
    } else if (kind === 'bollard' || key === 'lejos') {
      tip = 'En reversa, volante a la izquierda lleva la cola hacia la línea blanca. Usá movimientos chicos de volante (⅛ de vuelta) y volvé al centro: si dejás el volante girado, la cola se sigue abriendo.';
    } else if (kind === 'cone') {
      tip = 'Te pasaste de largo. Regulá la velocidad con el freno desde el principio para poder frenar justo cuando la cola pasa la línea FIN.';
    }
  } else if (stage === 1) {
    if (kind === 'cone') {
      const sideSign = hit.x > carCenter().x ? 1 : -1;
      const turningToward = Math.sign(ctx.wheel) === sideSign && Math.abs(ctx.wheel) > 60;
      const rearHalf = ctx.zone === 'siderear' || ctx.zone === 'rear';
      if (turningToward && rearHalf) {
        tip = 'Las ruedas de atrás cortan camino por adentro de la curva. Giraste hacia el cono antes de tiempo: esperá a que el cono llegue a la altura de tu rueda trasera (lo ves en el espejo) y recién ahí volante a tope.';
      } else if (turningToward) {
        tip = 'Giraste hacia el cono antes de pasarlo. Seguí derecho hasta que el cono llegue a la altura de tu rueda trasera y recién ahí girá hacia ese lado.';
      } else if (rearHalf) {
        tip = 'Pasaste muy pegado al cono. Acercate a los conos con tu costado a medio metro, no menos.';
      } else {
        tip = 'Llegaste tarde a este cono: tenías que haber cambiado el volante antes. Si venías girando a la izquierda, cambiá a tope a la derecha cuando el cono siguiente aparece entre el espejo de adentro y el parante derecho. Si venías girando a la derecha, cambiá cuando aparece pegado al parante izquierdo. Y andá más despacio.';
      }
    } else if (key.startsWith('lado')) {
      tip = 'El slalom alterna: si pasaste el cono anterior por un lado, este va por el otro. Después de cada cono hay que cambiar el volante a tope para el lado contrario.';
    } else if (key === 'reversa') {
      tip = 'En el slalom no se puede ir marcha atrás. Si ves que no llegás, frená, girá el volante con el auto quieto y seguí hacia adelante muy despacio.';
    } else if (kind === 'block') {
      tip = 'Los bidones marcan la entrada al slalom: pasalos por la derecha, por el carril de estacionamiento, y empezá el zigzag recién después.';
    } else if (kind === 'bollard') {
      tip = 'Mantenete en el carril de estacionamiento hasta pasar los bidones; recién ahí empezá el zigzag.';
    } else if (kind === 'curb') {
      tip = 'Dejaste que el auto se cruzara demasiado y llegaste al cordón. Cambiá el volante para el otro lado antes: no esperes a estar encima del cono siguiente.';
    }
  } else if (stage === 2) {
    if (kind === 'fence') {
      if (ctx.zone === 'rear' || (ctx.zone === 'siderear' && ctx.gear === 'R')) {
        tip = 'Retrocediste de más. Atrás del auto quedan solo 50 cm: en la maniobra 1 frená cuando la cámara o el sensor marque unos 25 cm y seguí con la maniobra 2 hacia adelante.';
      } else if (ctx.zone === 'front' || ctx.zone === 'sidefront') {
        tip = 'La trompa barre hacia la valla de adelante. Arrancá la maniobra un poco más atrás (tu paragolpes trasero 40 cm pasando la valla) y no pases de unos 45° antes de girar a la izquierda.';
      } else {
        tip = 'Empezaste muy cerca de las vallas. Pasá con tu costado derecho a medio metro de las puntas.';
      }
    } else if (kind === 'curb') {
      tip = ctx.wheel > 25
        ? 'Seguías con el volante a la derecha. Cuando el auto quede a unos 45°, volante a tope a la izquierda.'
        : 'Entraste con mucho ángulo. Cambiá el volante a la izquierda un poco antes, a unos 45°.';
    } else if (key === 'maniobras') {
      tip = 'Se puede en 3: 1) R con volante a tope a la derecha hasta unos 45° y después a tope a la izquierda hasta quedar a 25 cm de la valla de atrás; 2) D con volante a tope a la derecha hasta quedar derecho; 3) R con volante a tope a la izquierda hasta quedar derecho.';
    }
  }
  if (!tip) tip = 'Hacelo más despacio: con el impulso de la caja alcanza, y a menos velocidad tenés tiempo de corregir el volante.';
  return { where, tip };
}

function startReplay() {
  const p = replay.pending;
  replay.pending = null;
  replay.info = p;
  replay.real = { car: { ...car }, cones: course.cones.map(c => ({ ...c })) };
  replay.end = game.clock;
  replay.frames = rec.filter(f => f.t >= game.clock - REPLAY_SECS);
  if (replay.frames.length < 2) { replay.real = null; return; }
  replay.on = true;
  game.paused = true;
  input.gasP = input.brakeP = 0;
  const { where, tip } = faultTip(p);
  $('#rpTitle').textContent = p.msg;
  $('#rpWhy').textContent = where;
  $('#rpTip').textContent = tip;
  $('#replay').hidden = false;
  restartReplay();
}

function restartReplay() {
  replay.t = replay.frames[0].t;
  fx.particles = []; fx.popups = [];
  applyFrame(replay.frames[0]);
  for (const c of course.cones) { c.vx = 0; c.vy = 0; c.spin = 0; }
  snapCamera();
}

function applyFrame(fr) {
  car.x = fr.x; car.y = fr.y; car.h = fr.h; car.v = fr.v; car.wheel = fr.wheel;
  car.delta = car.wheel / CAR.wheelMax * CAR.maxSteer;
  if (car.gear !== fr.gear) { car.gear = fr.gear; updateGearUI(); }
  course.cones.forEach((c, i) => {
    const s = fr.cones[i];
    if (!s) return;
    c.x = s[0]; c.y = s[1]; c.rot = s[2]; c.knocked = s[3];
  });
}

function stepReplay(dt) {
  replay.t = Math.min(replay.end, replay.t + dt * replay.speed);
  const fr = replay.frames;
  let i = 0;
  while (i < fr.length - 1 && fr[i + 1].t <= replay.t) i++;
  applyFrame(fr[i]);
  updateCamera(dt);
  const left = replay.end - replay.t;
  $('#rpBadge').textContent = left > 0.02 ? `▶ Repetición ×${replay.speed} · ${wheelText(car.wheel)}` : '■ Momento de la falta';
}

function endReplay(restore) {
  if (!replay.on) { replay.pending = null; return; }
  replay.on = false;
  replay.pending = null;
  $('#replay').hidden = true;
  if (restore && replay.real) {
    Object.assign(car, replay.real.car);
    course.cones.forEach((c, i) => Object.assign(c, replay.real.cones[i]));
    updateGearUI();
  }
  replay.real = null;
  game.paused = false;
}

function retryStage() {
  const s = game.stage;
  endReplay(false);
  game.log = game.log.filter(e => e.stage !== s);
  for (const k of [...game.faultKeys]) if (k.startsWith(s + ':')) game.faultKeys.delete(k);
  buildCourse();
  placeCar(STAGES[s].start);
  fx.tracks = []; fx.particles = []; fx.popups = []; fx.hitstop = 0; fx.flash = 0; fx.shake = 0;
  rec.length = 0;
  initStage();
  updateFaultPill();
  snapCamera();
}

function drawReplayPath() {
  const fr = replay.frames;
  ctx.save();
  ctx.lineWidth = 0.07;
  ctx.setLineDash([0.25, 0.18]);
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath();
  fr.forEach((f, i) => {
    const p = carPoint(CAR.length / 2 - CAR.rearOH, 0, f);
    if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y);
  });
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 0.22;
  const step = Math.max(1, Math.floor(fr.length / 5));
  const saved = { x: car.x, y: car.y, h: car.h };
  for (let i = 0; i < fr.length; i += step) {
    if (fr[i].t > replay.t) break;
    car.x = fr[i].x; car.y = fr[i].y; car.h = fr[i].h;
    drawCar('#ffffff');
  }
  Object.assign(car, saved);
  ctx.restore();
}

function drawReplayMark() {
  const h = replay.info && replay.info.hit;
  if (!h || replay.end - replay.t > 0.02) return;
  const p = worldToScreen(h);
  const k = (performance.now() / 700) % 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.strokeStyle = `rgba(255,59,59,${1 - k})`;
  ctx.lineWidth = 4 * dpr;
  ctx.beginPath();
  ctx.arc(p.x, p.y, (14 + k * 40) * dpr, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#ff3b3b';
  ctx.beginPath();
  ctx.arc(p.x, p.y, 7 * dpr, 0, Math.PI * 2);
  ctx.fill();
}

const STAGES = [
  {
    key: 'reversa',
    title: 'Etapa 1 · Marcha atrás',
    goal: 'Estás en el carril de estacionamiento. Poné R y retrocedé 50 m en línea recta, pegado al cordón (ideal: menos de 50 cm) y sin tocar los palitos, hasta que la cola pase la línea FIN. Después frená del todo.',
    start: { x: START_X, y: 0, h: 0 },
    init(st) { st.maxGap = 0; st.still = 0; st.sum = 0; st.time = 0; },
    update(st, dt) {
      const rb = rearY();
      if (car.v < -0.02 && rb > REV_LINE - 0.3 && rb < -0.8) {
        const g = curbGaps(), m = Math.max(g.rear, g.front);
        st.maxGap = Math.max(st.maxGap, m);
        st.sum += m * dt;
        st.time += dt;
        if (m > 0.9) addFault('lejos', 'Te alejaste más de 90 cm del cordón', 'grave');
      }
      st.still = rb <= REV_LINE && Math.abs(car.v) < 0.03 ? st.still + dt : 0;
      return st.still > 0.5;
    },
    finish(st) {
      if (st.maxGap > 0.5 && st.maxGap <= 0.9) addFault('medio', `Llegaste a ${cm(st.maxGap)} del cordón (ideal: menos de 50)`, 'obs');
      const ang = Math.abs(car.h) / DEG;
      if (ang > 5) addFault('torcido', `Terminaste torcido (${Math.round(ang)}°)`, 'obs');
      if (st.time > 0) addFault('prom', `Distancia promedio al cordón: ${cm(st.sum / st.time)} · máxima: ${cm(st.maxGap)}`, 'info');
    },
    chips(st) {
      const g = curbGaps();
      return [gapChip('Cordón tras', g.rear), gapChip('del', g.front)];
    },
  },
  {
    key: 'slalom',
    title: 'Etapa 2 · Slalom',
    goal: 'Hacé zigzag entre los 5 conos de la línea entre el carril de estacionamiento y el del medio (separados 6,4 m), alternando lados, sin tocarlos y sin ir marcha atrás. Abrí la guía para ver cómo.',
    start: { x: START_X, y: -8, h: 0 },
    init(st) { st.next = 0; st.side = 0; st.ok = 0; st.prevY = carCenter().y; st.maxSpeed = 0; },
    update(st) {
      const c = carCenter();
      while (st.next < SLALOM.n) {
        const cone = course.cones[st.next];
        if (!(st.prevY < cone.y0 && c.y >= cone.y0)) break;
        const side = c.x < cone.x0 ? -1 : 1;
        if (st.side && side === st.side) {
          addFault('lado' + st.next, `Cono ${st.next + 1}: lo pasaste del mismo lado que el anterior`, 'grave');
        } else if (!cone.knocked) {
          st.ok++;
          popup('✓', cone.x0, cone.y0 + 0.6, '#44d486');
          sfx.ding();
        }
        st.side = side;
        st.next++;
      }
      st.prevY = c.y;
      st.maxSpeed = Math.max(st.maxSpeed, Math.abs(car.v));
      if (car.v < -0.15) addFault('reversa', 'Fuiste marcha atrás durante el slalom', 'grave');
      return st.next >= SLALOM.n && c.y > SLALOM.end + 5;
    },
    finish(st) {
      if (st.maxSpeed > 4.2) addFault('rapido', `Fuiste rápido (${Math.round(st.maxSpeed * 3.6)} km/h). Más despacio se controla mejor`, 'obs');
      addFault('conos', `Conos bien pasados: ${st.ok} de ${SLALOM.n}`, 'info');
    },
    chips(st) {
      return [{ text: `Conos ${st.ok}/${SLALOM.n}`, cls: st.ok === st.next ? 'ok' : 'warn' }];
    },
  },
  {
    key: 'estacionar',
    title: 'Etapa 3 · Estacionar en el puesto 2',
    goal: 'Estacioná en paralelo dentro del puesto 2 (entre las vallas, que dejan 50 cm adelante y 50 cm atrás del auto), pegado al cordón y en 3 maniobras como máximo. Cuando estés, frená y poné P.',
    start: { x: -4.6, y: SLALOM.end + 2, h: 0 },
    init(st) { st.changes = 0; st.dir = dirOf(car.gear); },
    update() { return false; },
    onGear(st, g) {
      const d = dirOf(g);
      if (d) {
        if (st.dir && d !== st.dir) {
          st.changes++;
          if (st.changes > MAX_MANIOBRAS) addFault('maniobras', `Usaste más de ${MAX_MANIOBRAS} maniobras`, 'grave');
        }
        st.dir = d;
      }
      if (g !== 'P') return false;
      const c = carCenter();
      if (c.y > PARK_Y0 - 3 && c.y < PARK_Y0 + 3 * course.L + 3 && c.x > -4.8) return true;
      toast('Para terminar, estacioná en el puesto 2 y poné P');
      return false;
    },
    finish(st) {
      const bay = course.bays[1];
      const inside = carCorners().every(p => p.x >= -BAY_DEPTH - 0.15 && p.x <= 0.05 && p.y >= bay.y0 + 0.03 && p.y <= bay.y1 - 0.03);
      if (!inside) {
        addFault('fuera', 'El auto no quedó completo dentro del puesto 2', 'grave');
      } else {
        const g = curbGaps(), m = Math.max(g.rear, g.front);
        if (m > 0.8) addFault('lejos', `Quedaste a ${cm(m)} del cordón (muy lejos)`, 'grave');
        else if (m > 0.4) addFault('medio', `Quedaste a ${cm(m)} del cordón (ideal: menos de 40)`, 'obs');
        const ang = Math.abs(car.h) / DEG;
        if (ang > 12) addFault('torcido', `Quedaste muy torcido (${Math.round(ang)}°)`, 'grave');
        else if (ang > 5) addFault('torcido', `Quedaste un poco torcido (${Math.round(ang)}°)`, 'obs');
        const front = bay.y1 - carPoint(CAR.wheelbase + CAR.frontOH, 0).y, back = rearY() - bay.y0;
        addFault('pos', `Espacio adelante ${cm(front)} · atrás ${cm(back)}`, 'info');
      }
      addFault('cambios', `Maniobras: ${st.changes} de ${MAX_MANIOBRAS} permitidas`, 'info');
    },
    chips(st) {
      const g = curbGaps();
      return [gapChip('Cordón tras', g.rear), gapChip('del', g.front), { text: `Maniobras ${st.changes}/${MAX_MANIOBRAS}`, cls: st.changes > MAX_MANIOBRAS ? 'bad' : st.changes === MAX_MANIOBRAS ? 'warn' : '' }];
    },
  },
];

function gapChip(label, g) {
  const cls = g <= 0.5 ? 'ok' : g <= 0.9 ? 'warn' : 'bad';
  return { text: `${label} ${g > 3 ? '+3 m' : cm(g)}`, cls };
}

function placeCar(p) {
  car.x = p.x; car.y = p.y; car.h = p.h; car.v = 0; car.wheel = 0; car.delta = 0; car.gear = 'P';
  input.centering = false;
  updateGearUI();
}

function initStage() {
  game.st = {};
  game.contacts = {};
  STAGES[game.stage].init(game.st);
  updateObjective();
}

function startMode(mode, stage) {
  game.mode = mode;
  game.stage = stage;
  game.log = [];
  game.faultKeys = new Set();
  game.results = [];
  game.done = false;
  buildCourse();
  placeCar(STAGES[stage].start);
  fx.tracks = []; fx.particles = []; fx.popups = []; fx.hitstop = 0; fx.flash = 0; fx.shake = 0; fx.glow = 0;
  rec.length = 0;
  endReplay(false);
  initStage();
  updateFaultPill();
  game.running = true;
  closeModals();
  snapCamera();
  if (mode === 'exam') toast('Examen completo: arrancás con la marcha atrás');
}

function completeStage() {
  const S = STAGES[game.stage];
  game.finishing = true;
  if (S.finish) S.finish(game.st);
  game.finishing = false;
  const grave = game.log.some(e => e.stage === game.stage && e.type === 'grave');
  game.results.push({ stage: game.stage, ok: !grave });
  bumpStat(S.key, !grave);
  fx.hitstop = 0.25;
  fx.glow = 1;
  fx.punch = 0.05;
  vibrate([20, 40, 20]);
  if (grave) sfx.meh(); else sfx.win();
  stamp(grave ? `Etapa ${game.stage + 1} con errores` : `Etapa ${game.stage + 1} ✓`, grave ? 'bad' : '');
  if (game.mode === 'exam' && game.stage < STAGES.length - 1) {
    game.stage++;
    initStage();
  } else {
    game.done = true;
    if (game.mode === 'exam') bumpStat('exam', game.results.every(r => r.ok));
    setTimeout(showResults, 1300);
  }
}

function bumpStat(key, ok) {
  const s = stats[key] || { tries: 0, passes: 0 };
  s.tries++;
  if (ok) s.passes++;
  stats[key] = s;
  saveJSON('vl208-stats', stats);
}

function setGear(g) {
  if (!game.running || game.paused || game.done || g === car.gear) return;
  const moving = Math.abs(car.v) > 0.25;
  if (moving && (g === 'P' || (g === 'R' && car.v > 0) || (g === 'D' && car.v < 0))) {
    toast(`Frená hasta detenerte antes de poner ${g}`);
    sfx.buzz();
    return;
  }
  if (g === 'P' || Math.abs(car.v) <= 0.25) car.v = g === 'N' ? car.v : 0;
  car.gear = g;
  sfx.click();
  updateGearUI();
  const S = STAGES[game.stage];
  if (S.onGear && S.onGear(game.st, g)) completeStage();
}

function updateGearUI() {
  document.querySelectorAll('.gear').forEach(b => b.classList.toggle('active', b.dataset.g === car.gear));
}

function updateObjective() {
  const S = STAGES[game.stage];
  $('#stageName').textContent = game.mode === 'exam' ? `Examen · ${S.title.replace('Etapa ', '')}` : S.title;
  $('#objText').textContent = S.goal;
  showGoal(false);
}
function showGoal(on) {
  $('#objText').hidden = !on;
  $('#objInfo').setAttribute('aria-expanded', on ? 'true' : 'false');
  $('#objInfo').classList.toggle('on', on);
}

let toastTimer = null;
function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
function stamp(text, cls) {
  const s = $('#stamp');
  s.textContent = text;
  s.className = cls || '';
  void s.offsetWidth;
  s.classList.add('show');
}

function showResults() {
  const exam = game.mode === 'exam';
  const allOk = game.results.every(r => r.ok);
  let html = '';
  if (exam) html += `<p class="verdict ${allOk ? 'ok' : 'bad'}">${allOk ? '¡Examen aprobado!' : 'Examen no aprobado'}</p><p class="lead">${allOk ? 'Hiciste las tres pruebas sin faltas graves.' : 'Revisá las faltas y volvé a intentar.'}</p>`;
  else html += `<p class="verdict ${allOk ? 'ok' : 'bad'}">${allOk ? '¡Bien hecho!' : 'Con errores'}</p>`;
  for (const r of game.results) {
    const S = STAGES[r.stage];
    const items = game.log.filter(e => e.stage === r.stage);
    html += `<div class="res-stage"><h4><span>${S.title}</span><span class="tag ${r.ok ? 'ok' : 'bad'}">${r.ok ? 'Aprobada' : 'Desaprobada'}</span></h4>`;
    html += items.length ? `<ul>${items.map(e => `<li class="${e.type}">${e.msg}</li>`).join('')}</ul>` : '<ul><li class="info">Sin observaciones.</li></ul>';
    html += '</div>';
  }
  $('#resultBody').innerHTML = html;
  const next = $('#btnNext');
  next.hidden = exam || game.stage >= STAGES.length - 1;
  openModal('#result');
}

function openModal(sel) {
  document.querySelectorAll('.modal').forEach(m => { m.hidden = m !== $(sel); });
  game.paused = true;
  input.gasP = input.brakeP = 0;
  refreshMenuStats();
}
function closeModals() {
  document.querySelectorAll('.modal').forEach(m => { m.hidden = true; });
  game.paused = false;
}
function refreshMenuStats() {
  ['reversa', 'slalom', 'estacionar'].forEach((k, i) => {
    const s = stats[k];
    $('#st' + i).textContent = s ? `${s.passes}/${s.tries} bien` : 'Sin intentos';
  });
}

const cv = $('#world');
let ctx = cv.getContext('2d');
const rcv = $('#rear'), rctx = rcv.getContext('2d');
let dpr = 1, ppm = 30, anchor = { x: 0, y: 0 }, shakeOff = { x: 0, y: 0 };

function resize() {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.round(innerWidth * dpr);
  cv.height = Math.round(innerHeight * dpr);
}
window.addEventListener('resize', resize);
resize();

function rearSplit() {
  return rearVisible() && rearBoxWidth() > innerWidth * 0.3 ? 1 : 0;
}
function rearBoxWidth() {
  return Math.min(innerWidth * 0.54, 380);
}
function camTargetX(x) {
  const fixed = settings.view === 'fixed' ? x * 0.6 + ROAD.mid * 0.4 : x;
  return fixed + (x - fixed) * cam.split;
}
function snapCamera() {
  const c = carCenter();
  cam.split = rearSplit();
  cam.x = camTargetX(c.x);
  cam.y = c.y;
  cam.a = settings.view === 'follow' ? car.h : 0;
}
function updateCamera(dt) {
  const c = carCenter(), f = fwd(car.h);
  const look = clamp(car.v, -2.5, 5) * 0.6;
  cam.split += (rearSplit() - cam.split) * (1 - Math.exp(-dt * 6));
  const tx = camTargetX(c.x + f.x * look), ty = c.y + f.y * look;
  const k = 1 - Math.exp(-dt * 5);
  cam.x += (tx - cam.x) * k;
  cam.y += (ty - cam.y) * k;
  const ta = settings.view === 'follow' ? car.h : 0;
  let da = ta - cam.a;
  while (da > Math.PI) da -= 2 * Math.PI;
  while (da < -Math.PI) da += 2 * Math.PI;
  cam.a += da * (1 - Math.exp(-dt * 4));
}

function applyWorld() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.translate(anchor.x + shakeOff.x, anchor.y + shakeOff.y);
  ctx.scale(ppm, -ppm);
  ctx.rotate(cam.a);
  ctx.translate(-cam.x, -cam.y);
}
function worldToScreen(p) {
  const dx = p.x - cam.x, dy = p.y - cam.y, c = Math.cos(cam.a), s = Math.sin(cam.a);
  const rx = dx * c - dy * s, ry = dx * s + dy * c;
  return { x: anchor.x + shakeOff.x + rx * ppm, y: anchor.y + shakeOff.y - ry * ppm };
}
function rr(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y);
  c.quadraticCurveTo(x + w, y, x + w, y + r);
  c.lineTo(x + w, y + h - r);
  c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  c.lineTo(x + r, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - r);
  c.lineTo(x, y + r);
  c.quadraticCurveTo(x, y, x + r, y);
  c.closePath();
}
function circle(x, y, r, fill) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}
function worldText(str, x, y, size, color, painted, weight = 800) {
  const k = 50;
  ctx.save();
  ctx.translate(x, y);
  if (!painted) ctx.rotate(-cam.a);
  ctx.scale(1 / k, -1 / k);
  ctx.font = `${weight} ${size * k}px 'Barlow Condensed', sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(str, 0, 0);
  ctx.restore();
}

const SUN = { x: -0.5, y: -0.38 };
const CAM_H = 16;
const PXM = 64;
const PAINT_WHITE = 'rgba(238,236,228,0.92)';
const PAINT_YELLOW = '#e8b31f';
const SHADE = a => `rgba(8,10,18,${a})`;
const lift = (x, y, h) => {
  const k = h / (CAM_H - h);
  return [x + (x - cam.x) * k, y + (y - cam.y) * k];
};

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function mkCanvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function noiseField(size, cx, cy, rnd) {
  const lat = new Float32Array(cx * cy);
  for (let i = 0; i < lat.length; i++) lat[i] = rnd();
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = y * cy / size, iy = Math.floor(fy), ty = fy - iy, sy = ty * ty * (3 - 2 * ty), iy1 = (iy + 1) % cy;
    for (let x = 0; x < size; x++) {
      const fxx = x * cx / size, ix = Math.floor(fxx), tx = fxx - ix, sx = tx * tx * (3 - 2 * tx), ix1 = (ix + 1) % cx;
      const a = lat[iy * cx + ix], b = lat[iy * cx + ix1], c = lat[iy1 * cx + ix], d = lat[iy1 * cx + ix1];
      out[y * size + x] = a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    }
  }
  return out;
}
function pixelTex(size, shade) {
  const c = mkCanvas(size), g = c.getContext('2d'), img = g.createImageData(size, size), d = img.data;
  for (let i = 0, n = size * size; i < n; i++) shade(i, d, i * 4);
  g.putImageData(img, 0, 0);
  return c;
}
function worldPattern(canvas) {
  const p = ctx.createPattern(canvas, 'repeat');
  p.setTransform(new DOMMatrix().scale(1 / PXM));
  return p;
}

const PAT = (function buildPatterns() {
  const rnd = rng(20240601), S = 512;
  const a1 = noiseField(S, 3, 3, rnd), a2 = noiseField(S, 12, 12, rnd), a3 = noiseField(S, 48, 48, rnd);
  const asphalt = pixelTex(S, (i, d, o) => {
    let v = 112 + (a1[i] - 0.5) * 20 + (a2[i] - 0.5) * 14 + (a3[i] - 0.5) * 10 + (rnd() - 0.5) * 16;
    const r = rnd();
    if (r < 0.014) v += 34; else if (r < 0.04) v -= 20;
    d[o] = v; d[o + 1] = v + 1; d[o + 2] = v + 5; d[o + 3] = 255;
  });
  const g1 = noiseField(S, 4, 4, rnd), g2 = noiseField(S, 14, 14, rnd), g3 = noiseField(S, 160, 40, rnd);
  const grass = pixelTex(S, (i, d, o) => {
    const m = g1[i] * 0.55 + g2[i] * 0.45, dry = clamp((g1[i] - 0.5) * 3, 0, 1), s = (g3[i] - 0.5) * 20 + (rnd() - 0.5) * 14;
    d[o] = 74 + m * 30 + dry * 40 + s * 0.7;
    d[o + 1] = 108 + m * 34 + dry * 12 + s;
    d[o + 2] = 50 + m * 14 + dry * 10 + s * 0.4;
    d[o + 3] = 255;
  });
  const c1 = noiseField(256, 6, 6, rnd);
  const grain = pixelTex(256, (i, d, o) => {
    const v = (c1[i] - 0.5) * 0.5 + (rnd() - 0.5) * 0.6;
    d[o] = d[o + 1] = d[o + 2] = v > 0 ? 255 : 0;
    d[o + 3] = Math.abs(v) * 80;
  });
  const w1 = noiseField(256, 24, 24, rnd), w2 = noiseField(256, 5, 5, rnd);
  const wear = pixelTex(256, (i, d, o) => {
    const v = w1[i] * 0.6 + w2[i] * 0.4 + (rnd() - 0.5) * 0.4;
    d[o] = 108; d[o + 1] = 109; d[o + 2] = 113;
    d[o + 3] = v > 0.6 ? clamp((v - 0.6) * 1100, 0, 190) : 0;
  });
  const chip = pixelTex(256, (i, d, o) => {
    const v = w2[i] * 0.55 + w1[i] * 0.45 + (rnd() - 0.5) * 0.3;
    d[o] = 176; d[o + 1] = 166; d[o + 2] = 140;
    d[o + 3] = v > 0.63 ? clamp((v - 0.63) * 1200, 0, 170) : 0;
  });
  const cob = mkCanvas(128), cg = cob.getContext('2d');
  cg.fillStyle = '#5a564f';
  cg.fillRect(0, 0, 128, 128);
  for (let r = 0; r < 16; r++) {
    for (let c = -1; c < 16; c++) {
      const v = 124 + rnd() * 44, ox = (r % 2) * 4;
      cg.fillStyle = `rgb(${v + 5},${v + 1},${v - 6})`;
      rr(cg, c * 8 + ox + 0.6, r * 8 + 0.6, 6.8, 6.8, 1.7);
      cg.fill();
      cg.fillStyle = 'rgba(255,255,255,0.18)';
      cg.fillRect(c * 8 + ox + 1.8, r * 8 + 4.6, 3.6, 1.3);
    }
  }
  return { asphalt: worldPattern(asphalt), grass: worldPattern(grass), grain: worldPattern(grain), wear: worldPattern(wear), chip: worldPattern(chip), cobble: worldPattern(cob) };
})();

const SPR = (function buildSprites() {
  const blob = (seed, r, g, b) => {
    const rnd = rng(seed), c = mkCanvas(128), k = c.getContext('2d');
    for (let i = 0; i < 9; i++) {
      const x = 64 + (rnd() - 0.5) * 56, y = 64 + (rnd() - 0.5) * 56, rad = 16 + rnd() * 20;
      const gr = k.createRadialGradient(x, y, 1, x, y, rad);
      gr.addColorStop(0, `rgba(${r},${g},${b},0.75)`);
      gr.addColorStop(0.6, `rgba(${r},${g},${b},0.4)`);
      gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
      k.fillStyle = gr;
      k.fillRect(0, 0, 128, 128);
    }
    return c;
  };
  const glow = (r, g, b) => {
    const c = mkCanvas(64), k = c.getContext('2d'), gr = k.createRadialGradient(32, 32, 1, 32, 32, 32);
    gr.addColorStop(0, `rgba(${r},${g},${b},0.85)`);
    gr.addColorStop(0.35, `rgba(${r},${g},${b},0.35)`);
    gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
    k.fillStyle = gr;
    k.fillRect(0, 0, 64, 64);
    return c;
  };
  const canopy = (seed, pal, sparse) => {
    const rnd = rng(seed), S = 256, R = S / 2, c = mkCanvas(S), k = c.getContext('2d');
    const sh = mkCanvas(128), ks = sh.getContext('2d');
    const clumps = [];
    for (let i = 0, n = sparse ? 15 : 30; i < n; i++) {
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * R * (sparse ? 0.7 : 0.64), r = R * (sparse ? 0.12 + rnd() * 0.11 : 0.2 + rnd() * 0.14);
      clumps.push({ x: R + Math.cos(a) * d, y: R + Math.sin(a) * d, r });
    }
    clumps.sort((p, q) => (p.x + p.y) - (q.x + q.y));
    const disc = (g, x, y, r, fill) => { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = fill; g.fill(); };
    for (const q of clumps) disc(k, q.x - q.r * 0.1, q.y - q.r * 0.1, q.r, pal[0]);
    for (const q of clumps) {
      disc(k, q.x, q.y, q.r * 0.92, pal[1]);
      disc(k, q.x + q.r * 0.2, q.y + q.r * 0.2, q.r * 0.62, pal[2]);
      disc(k, q.x + q.r * 0.36, q.y + q.r * 0.36, q.r * 0.3, pal[3]);
    }
    k.globalCompositeOperation = 'source-atop';
    for (let i = 0; i < 700; i++) {
      const x = rnd() * S, y = rnd() * S, lightSide = (x + y) / (2 * S);
      disc(k, x, y, 1.2 + rnd() * 2.6, rnd() < 0.25 + lightSide * 0.5 ? 'rgba(210,235,140,0.22)' : 'rgba(10,30,10,0.26)');
    }
    ks.shadowColor = 'rgba(5,7,12,0.5)';
    ks.shadowBlur = 5;
    ks.shadowOffsetX = 400;
    for (let i = 0; i < (sparse ? 60 : 150); i++) {
      const a = rnd() * Math.PI * 2, d = Math.pow(rnd(), 0.62) * 50;
      disc(ks, 64 + Math.cos(a) * d - 400, 64 + Math.sin(a) * d, 2.5 + rnd() * 6, '#000');
    }
    return { img: c, shadow: sh };
  };
  const carShadow = mkCanvas(126, 242), cs = carShadow.getContext('2d');
  cs.shadowColor = 'rgba(6,8,16,0.5)';
  cs.shadowBlur = 11;
  cs.fillStyle = 'rgba(6,8,16,0.42)';
  rr(cs, 16, 16, 94, 210, 20);
  cs.fill();
  const greens = [
    ['#23431f', '#37662b', '#4c8236', '#6ea146'],
    ['#284a22', '#3f702e', '#598d3b', '#7dad4f'],
    ['#2f4a1e', '#4a6d29', '#668a35', '#89a84a'],
  ];
  return {
    dirt: [blob(11, 150, 124, 92), blob(12, 138, 116, 84), blob(13, 160, 136, 100)],
    stain: [blob(21, 16, 17, 22), blob(22, 20, 20, 24)],
    glowRed: glow(255, 40, 30),
    glowWhite: glow(255, 255, 245),
    carShadow,
    canopy: [canopy(101, greens[0]), canopy(102, greens[1]), canopy(103, greens[2]), canopy(104, greens[1]), canopy(105, ['#43291e', '#6d3f2b', '#93593a', '#b87c4e'])],
    sparse: [canopy(201, greens[1], true), canopy(202, greens[2], true), canopy(203, greens[0], true)],
  };
})();

const SIDE = { walk: 1.2, cob: 2.2, kerb: 2.32 };
const BATH = { x0: 2.55, y0: -6.2, x1: 6.45, y1: -0.9, h: 2.6 };
const AUX = { x0: 2.65, y0: PARK_Y0 + 2, x1: 7.65, y1: PARK_Y0 + 9, h: 2.8 };
const BOOTH = { x0: 2.9, y0: PARK_Y0 + 11, x1: 4.9, y1: PARK_Y0 + 13.2, h: 2.4 };
const BATH_WEST = [
  [0, 1, 0, 2.6, '#dcd5c6'],
  [0, 0.22, 0, 1.45, '#e6d08a'], [0.22, 0.33, 0, 1.9, '#3b3440'], [0.33, 0.47, 0, 1.45, '#b7c3cc'], [0.47, 0.58, 0, 1.9, '#9d89bd'],
  [0.58, 0.63, 0, 1.45, '#f08c4c'], [0.63, 0.74, 0, 1.9, '#3b3440'], [0.74, 0.8, 0, 1.45, '#f08c4c'], [0.8, 1, 0, 1.45, '#8f3f86'],
  [0, 0.22, 1.45, 2.3, '#62c0d2'], [0.22, 0.52, 1.9, 2.3, '#ea6ea9'], [0.33, 0.47, 1.45, 1.9, '#ea6ea9'], [0.52, 0.8, 1.9, 2.3, '#de4f97'],
  [0.58, 0.63, 1.45, 1.9, '#de4f97'], [0.74, 0.8, 1.45, 1.9, '#de4f97'], [0.8, 1, 1.45, 2.3, '#b6d64a'],
  [0, 1, 2.3, 2.6, '#e8e6df'], [0.02, 0.98, 2.38, 2.42, '#9da3a6'], [0.02, 0.98, 2.48, 2.52, '#9da3a6'],
];
const ARROWS = [[-8.15, -40], [-8.15, -9], [-8.15, 29], [-8.15, 63], [-8.15, 96], [-5, -27], [-5, 8.5], [-5, 46], [-5, 84]];

const SCN = (function buildScenery() {
  const rnd = rng(77), patches = [], cracks = [], stains = [], dirt = [], lamps = [], covers = [];
  for (let y = -90; y < 150; y += 5 + rnd() * 7) {
    const w = 1 + rnd() * 2.2, h = 1.2 + rnd() * 3.5;
    patches.push({ x: ROAD.left + 0.3 + rnd() * (6.2 - w), y, w, h, c: rnd() < 0.65 ? SHADE(0.05 + rnd() * 0.08) : `rgba(214,210,198,${0.04 + rnd() * 0.06})` });
  }
  for (let y = -90; y < 150; y += 4 + rnd() * 7) {
    let x = ROAD.left + 0.4 + rnd() * 7.6, cy = y;
    const pts = [[x, cy]], along = rnd() < 0.4;
    for (let i = 0, n = 5 + rnd() * 6; i < n; i++) {
      x += along ? (rnd() - 0.5) * 0.25 : 0.2 + rnd() * 0.35;
      cy += along ? 0.25 + rnd() * 0.4 : (rnd() - 0.5) * 0.3;
      pts.push([Math.min(x, -0.3), cy]);
    }
    cracks.push({ pts, y });
  }
  for (let y = -90; y < 150; y += 2.5 + rnd() * 5) {
    const lane = [-1.25, -5, -8.15][Math.floor(rnd() * 3)];
    stains.push({ x: lane + (rnd() - 0.5) * 0.8, y, w: 0.35 + rnd() * 0.6, h: 0.5 + rnd() * 1.4, a: 0.12 + rnd() * 0.2, v: rnd() < 0.5 ? 0 : 1 });
  }
  for (let y = -90; y < 150; y += 1.6 + rnd() * 2.6) {
    dirt.push({ x: 2.6 + rnd() * 6, y, w: 0.9 + rnd() * 2, h: 0.9 + rnd() * 2, a: 0.45 + rnd() * 0.45, v: Math.floor(rnd() * 3) });
    dirt.push({ x: ROAD.left - 1.5 + (rnd() - 0.5) * 2, y: y + 1, w: 0.6 + rnd() * 1, h: 0.8 + rnd() * 1.8, a: 0.4 + rnd() * 0.45, v: Math.floor(rnd() * 3) });
  }
  for (let y = -90; y < 150; y += 2 + rnd() * 2) dirt.push({ x: 2.7 + rnd() * 0.5, y, w: 0.7 + rnd() * 0.5, h: 1.2 + rnd() * 1.2, a: 0.7, v: Math.floor(rnd() * 3) });
  for (const t of trees) dirt.push({ x: t.x, y: t.y, w: 1 + t.r * 0.25, h: 1 + t.r * 0.25, a: 0.9, v: Math.floor(t.t * 3) });
  for (let y = -84; y < 140; y += 24) lamps.push({ x: 2.5, y });
  for (const y of [-33, 11.5, 70]) covers.push({ x: -7.1 + rnd() * 0.6, y });
  const people = [
    { x: 0.8, y: 3.6, a: 1.2, vest: true, hair: '#2a2420' },
    { x: 0.7, y: 27.5, a: 1.6, vest: true, hair: '#d8d4cc' },
    { x: 0.75, y: PARK_Y0 - 1.6, a: 1.9, vest: true, hair: '#3a2c22' },
    { x: 0.85, y: PARK_Y0 + 15.6, a: 1.3, vest: true, hair: '#1e1c1c' },
    { x: 1.5, y: 5.3, a: 0.5, c: '#35507a', hair: '#b9b2a8' },
    { x: 1.9, y: 5.95, a: -2.4, c: '#7a3b3f', hair: '#4a382c' },
    { x: 1.6, y: PARK_Y0 + 11.2, a: 2.2, c: '#3d4658', hair: '#5a4636' },
  ];
  const benches = [{ x: 2.6, y: PARK_Y0 - 3.6 }, { x: 2.6, y: PARK_Y0 - 0.6 }, { x: 2.6, y: 9.2 }, { x: 2.6, y: -22 }];
  return { patches, cracks, stains, dirt, lamps, covers, people, benches };
})();

function paintRect(x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = PAT.wear;
  ctx.fillRect(x, y, w, h);
}
function boxShadow(o, a = 0.3) {
  const ox = SUN.x * o.h, oy = SUN.y * o.h;
  ctx.fillStyle = SHADE(a);
  ctx.beginPath();
  ctx.moveTo(o.x1, o.y1); ctx.lineTo(o.x0, o.y1); ctx.lineTo(o.x0 + ox, o.y1 + oy);
  ctx.lineTo(o.x0 + ox, o.y0 + oy); ctx.lineTo(o.x1 + ox, o.y0 + oy); ctx.lineTo(o.x1, o.y0);
  ctx.closePath();
  ctx.fill();
}
function wallQuad(ax, ay, bx, by, h0, h1, fill) {
  const p0 = lift(ax, ay, h0), p1 = lift(bx, by, h0), p2 = lift(bx, by, h1), p3 = lift(ax, ay, h1);
  ctx.beginPath();
  ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.lineTo(p3[0], p3[1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}
function wallPanels(ax, ay, bx, by, segs) {
  for (const [t0, t1, h0, h1, fill] of segs) wallQuad(ax + (bx - ax) * t0, ay + (by - ay) * t0, ax + (bx - ax) * t1, ay + (by - ay) * t1, h0, h1, fill);
}
function liftedRect(x0, y0, x1, y1, h, fill) {
  const a = lift(x0, y0, h), c = lift(x1, y1, h);
  ctx.fillStyle = fill;
  ctx.fillRect(a[0], a[1], c[0] - a[0], c[1] - a[1]);
  return [a[0], a[1], c[0] - a[0], c[1] - a[1]];
}
function boxWalls(o, faces) {
  if (cam.x > o.x1 && faces.e) wallPanels(o.x1, o.y0, o.x1, o.y1, faces.e);
  if (cam.y > o.y1 && faces.n) wallPanels(o.x0, o.y1, o.x1, o.y1, faces.n);
  if (cam.y < o.y0 && faces.s) wallPanels(o.x0, o.y0, o.x1, o.y0, faces.s);
  if (cam.x < o.x0 && faces.w) wallPanels(o.x0, o.y0, o.x0, o.y1, faces.w);
}

function drawCurb(x, y0, y1, roadSide) {
  const H = y1 - y0;
  ctx.fillStyle = PAINT_YELLOW;
  ctx.fillRect(x, y0, 0.2, H);
  ctx.fillStyle = PAT.chip;
  ctx.fillRect(x, y0, 0.2, H);
  ctx.fillStyle = 'rgba(255,240,170,0.35)';
  ctx.fillRect(roadSide < 0 ? x + 0.045 : x + 0.12, y0, 0.035, H);
  ctx.fillStyle = '#a47a12';
  ctx.fillRect(roadSide < 0 ? x : x + 0.16, y0, 0.04, H);
  ctx.fillStyle = 'rgba(60,40,0,0.3)';
  for (let y = Math.floor(y0); y < y1; y += 1) ctx.fillRect(x, y, 0.2, 0.025);
}

function drawGround(b) {
  const { y0, y1 } = b, H = y1 - y0, LL = ROAD.left;
  const R = (x0, x1, fill) => { ctx.fillStyle = fill; ctx.fillRect(x0, y0, x1 - x0, H); };
  const seen = (y, h) => y + h > y0 && y - h < y1;
  R(b.x0, b.x1, PAT.grass);
  if (b.x1 > 12.5) {
    R(13, b.x1, 'rgba(120,190,90,0.35)');
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    for (let y = Math.floor(y0 / 10) * 10; y < y1; y += 10) ctx.fillRect(13, y, b.x1 - 13, 5);
    R(12.55, 12.63, '#7f8880');
    ctx.fillStyle = '#566058';
    for (let y = Math.floor(y0 / 3) * 3; y < y1; y += 3) ctx.fillRect(12.5, y, 0.18, 0.18);
  }
  if (b.x0 < LL - 2.8) {
    R(LL - 12.2, LL - 3, PAT.asphalt);
    R(LL - 12.2, LL - 3, 'rgba(200,198,190,0.16)');
    for (const x of [LL - 6.05, LL - 9.1]) for (let y = Math.floor(y0 / 8) * 8; y < y1; y += 8) paintRect(x - 0.06, y + 2, 0.12, 3.5, PAINT_WHITE);
    R(LL - 12.4, LL - 12.2, '#b5b0a4');
    R(LL - 3, LL - 2.8, '#b5b0a4');
    R(LL - 3.04, LL - 3, SHADE(0.25));
  }
  for (const d of SCN.dirt) {
    if (!seen(d.y, d.h)) continue;
    ctx.globalAlpha = d.a;
    ctx.drawImage(SPR.dirt[d.v], d.x - d.w, d.y - d.h, d.w * 2, d.h * 2);
  }
  ctx.globalAlpha = 1;

  R(0.2, SIDE.walk, '#cbc6b9');
  ctx.fillStyle = 'rgba(70,64,52,0.28)';
  for (let y = Math.floor(y0 / 1.5) * 1.5; y < y1; y += 1.5) ctx.fillRect(0.2, y, SIDE.walk - 0.2, 0.03);
  R(0.2, SIDE.walk, PAT.grain);
  R(SIDE.walk, SIDE.cob, PAT.cobble);
  R(SIDE.walk - 0.02, SIDE.walk + 0.02, 'rgba(60,54,44,0.4)');
  R(SIDE.cob, SIDE.kerb, '#a8a396');
  R(SIDE.kerb, SIDE.kerb + 0.04, SHADE(0.18));
  for (const o of [BATH, AUX]) {
    ctx.fillStyle = '#c4bfb2';
    ctx.fillRect(SIDE.kerb, o.y0 - 0.7, o.x1 - SIDE.kerb + 0.6, o.y1 - o.y0 + 1.4);
    ctx.fillStyle = PAT.grain;
    ctx.fillRect(SIDE.kerb, o.y0 - 0.7, o.x1 - SIDE.kerb + 0.6, o.y1 - o.y0 + 1.4);
  }

  R(LL, 0, PAT.asphalt);
  R(LL, ROAD.center, SHADE(0.07));
  R(ROAD.parkLine, 0, 'rgba(210,204,190,0.2)');
  for (const p of SCN.patches) {
    if (!seen(p.y, p.h)) continue;
    ctx.fillStyle = p.c;
    rr(ctx, p.x, p.y, p.w, p.h, 0.12);
    ctx.fill();
  }
  for (const s of SCN.stains) {
    if (!seen(s.y, s.h)) continue;
    ctx.globalAlpha = s.a;
    ctx.drawImage(SPR.stain[s.v], s.x - s.w, s.y - s.h, s.w * 2, s.h * 2);
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = 'rgba(18,19,24,0.4)';
  ctx.lineWidth = 0.03;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (const c of SCN.cracks) {
    if (!seen(c.y, 5)) continue;
    c.pts.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
  }
  ctx.stroke();
  ctx.fillStyle = 'rgba(24,24,28,0.3)';
  for (let y = Math.floor(y0 / 4.5) * 4.5; y < y1; y += 4.5) ctx.fillRect(ROAD.parkLine, y, -ROAD.parkLine, 0.035);
  for (const c of SCN.covers) {
    if (!seen(c.y, 1)) continue;
    circle(c.x, c.y, 0.36, 'rgba(20,21,25,0.55)');
    circle(c.x, c.y, 0.31, '#5b5c60');
    circle(c.x, c.y, 0.24, '#4a4b4f');
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(c.x - 0.2, c.y - 0.015, 0.4, 0.03);
    ctx.fillRect(c.x - 0.015, c.y - 0.2, 0.03, 0.4);
  }
  for (const [x, dir] of [[0, -1], [LL, 1]]) {
    const gr = ctx.createLinearGradient(x, 0, x + dir * 0.7, 0);
    gr.addColorStop(0, SHADE(0.3));
    gr.addColorStop(1, SHADE(0));
    ctx.fillStyle = gr;
    ctx.fillRect(Math.min(x, x + dir * 0.7), y0, 0.7, H);
  }

  for (let y = Math.floor(y0 / 8) * 8; y < y1; y += 8) paintRect(ROAD.center - 0.06, y, 0.12, 3.5, PAINT_WHITE);
  paintRect(ROAD.parkLine - 0.06, y0, 0.12, H, PAINT_WHITE);
  for (const [ax, ay] of ARROWS) {
    if (!seen(ay + 1.6, 1.7)) continue;
    ctx.beginPath();
    ctx.moveTo(ax - 0.09, ay); ctx.lineTo(ax + 0.09, ay); ctx.lineTo(ax + 0.09, ay + 2); ctx.lineTo(ax + 0.4, ay + 2);
    ctx.lineTo(ax, ay + 3.2); ctx.lineTo(ax - 0.4, ay + 2); ctx.lineTo(ax - 0.09, ay + 2);
    ctx.closePath();
    ctx.fillStyle = 'rgba(238,236,228,0.8)';
    ctx.fill();
    ctx.fillStyle = PAT.wear;
    ctx.fill();
  }
  paintRect(-2.6, REV_LINE - 0.08, 2.6, 0.16, PAINT_WHITE);
  worldText('FIN', -1.3, REV_LINE - 1.1, 0.9, 'rgba(240,240,236,0.85)', true);
  for (const y of [-0.9, REV_LINE + 0.4]) {
    ctx.fillStyle = 'rgba(240,240,236,0.35)';
    ctx.fillRect(-2.2, y, 0.08, 0.6);
  }
  drawCurb(0, y0, y1, -1);
  drawCurb(LL - 0.2, y0, y1, 1);

  for (const o of [BATH, AUX, BOOTH]) if (seen((o.y0 + o.y1) / 2, 8)) boxShadow(o);
  ctx.strokeStyle = SHADE(0.2);
  ctx.lineWidth = 0.13;
  ctx.beginPath();
  for (const l of SCN.lamps) {
    if (!seen(l.y, 6)) continue;
    ctx.moveTo(l.x, l.y);
    ctx.lineTo(l.x + SUN.x * 8, l.y + SUN.y * 8);
  }
  ctx.stroke();
  for (const q of SCN.benches) {
    if (!seen(q.y, 2)) continue;
    ctx.fillStyle = SHADE(0.28);
    ctx.fillRect(q.x - 0.2, q.y - 0.18, 0.5, 1.6);
    ctx.fillStyle = '#d9d6cc';
    ctx.fillRect(q.x, q.y, 0.5, 1.6);
    ctx.fillStyle = '#efede6';
    ctx.fillRect(q.x + 0.05, q.y + 0.05, 0.4, 1.5);
  }
}

function drawBays() {
  const L = course.L;
  paintRect(-BAY_DEPTH - 0.05, PARK_Y0, 0.1, 3 * L, PAINT_YELLOW);
  for (let k = 0; k <= 3; k++) paintRect(-BAY_DEPTH, PARK_Y0 + k * L - 0.05, BAY_DEPTH, 0.1, PAINT_YELLOW);
  for (const bay of course.bays) worldText(String(bay.n), -1.15, (bay.y0 + bay.y1) / 2, 1.6, 'rgba(240,240,236,0.5)', true);
  if (settings.aids && game.stage === 2) {
    const bay = course.bays[1];
    ctx.fillStyle = 'rgba(68,212,134,0.16)';
    ctx.fillRect(-BAY_DEPTH, bay.y0, BAY_DEPTH, L);
  }
}

const GROUND = { cells: new Map(), pool: [], pxm: 0, S: 512 };
function groundCell(ix, iy) {
  const S = GROUND.S, wm = S / GROUND.pxm, m = 2 / GROUND.pxm, c = GROUND.pool.pop() || mkCanvas(S + 2), main = ctx;
  const k = c.getContext('2d');
  if (!k) throw new Error('sin memoria para el fondo');
  ctx = k;
  try {
    ctx.setTransform(GROUND.pxm, 0, 0, -GROUND.pxm, 1 - ix * S, (iy + 1) * S + 1);
    drawGround({ x0: ix * wm - m, x1: (ix + 1) * wm + m, y0: iy * wm - m, y1: (iy + 1) * wm + m });
  } finally {
    ctx = main;
  }
  return c;
}
function drawGroundCached(b, pxm) {
  const G = GROUND, S = G.S;
  if (Math.abs(pxm - G.pxm) > 1e-6) {
    for (const c of G.cells.values()) G.pool.push(c);
    G.cells.clear();
    G.pxm = pxm;
  }
  const wm = S / pxm, o = 1 / pxm, size = (S + 2) / pxm;
  const ix0 = Math.floor(b.x0 / wm), ix1 = Math.floor(b.x1 / wm), iy0 = Math.floor(b.y0 / wm), iy1 = Math.floor(b.y1 / wm);
  let made = 0;
  ctx.save();
  ctx.scale(1, -1);
  ctx.imageSmoothingEnabled = cam.a !== 0 || fx.punch > 0.004;
  for (let iy = iy0; iy <= iy1; iy++) {
    for (let ix = ix0; ix <= ix1; ix++) {
      const id = ix + ':' + iy;
      let c = G.cells.get(id);
      if (c) G.cells.delete(id); else { c = groundCell(ix, iy); made++; }
      G.cells.set(id, c);
      ctx.drawImage(c, ix * wm - o, -(iy + 1) * wm - o, size, size);
    }
  }
  ctx.restore();
  if (!made) {
    ahead: for (const iy of car.v < 0 ? [iy0 - 1, iy1 + 1] : [iy1 + 1, iy0 - 1]) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const id = ix + ':' + iy;
        if (G.cells.has(id)) continue;
        G.cells.set(id, groundCell(ix, iy));
        break ahead;
      }
    }
  }
  while (G.cells.size > 28) {
    const id = G.cells.keys().next().value;
    G.pool.push(G.cells.get(id));
    G.cells.delete(id);
  }
  while (G.pool.length > 6) {
    const c = G.pool.pop();
    c.width = 0; c.height = 0;
  }
}
function viewBounds() {
  const c = Math.cos(cam.a), s = Math.sin(cam.a);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [sx, sy] of [[0, 0], [cv.width, 0], [0, cv.height], [cv.width, cv.height]]) {
    const rx = (sx - anchor.x) / ppm, ry = (anchor.y - sy) / ppm, x = cam.x + rx * c + ry * s, y = cam.y - rx * s + ry * c;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return { x0: x0 - 1, x1: x1 + 1, y0: y0 - 1, y1: y1 + 1 };
}

function drawBuildings() {
  const B = BATH;
  boxWalls(B, {
    w: BATH_WEST,
    s: [[0, 0.5, 0, 1.3, '#e6d08a'], [0.5, 1, 0, 1.3, '#4fb4a6'], [0, 0.5, 1.3, 2.3, '#62c0d2'], [0.5, 1, 1.3, 2.3, '#8f3f86'], [0, 1, 2.3, 2.6, '#d9d7d0']],
    n: [[0, 0.5, 0, 1.3, '#8f3f86'], [0.5, 1, 0, 1.3, '#f08c4c'], [0, 0.5, 1.3, 2.3, '#b6d64a'], [0.5, 1, 1.3, 2.3, '#3f6fb5'], [0, 1, 2.3, 2.6, '#d9d7d0']],
    e: [[0, 0.5, 0, 2.3, '#ea6ea9'], [0.5, 1, 0, 2.3, '#62c0d2'], [0, 1, 2.3, 2.6, '#d9d7d0']],
  });
  liftedRect(B.x0 - 0.45, B.y0 - 0.45, B.x1 + 0.45, B.y1 + 0.45, 2.62, '#b9b5aa');
  const rf = liftedRect(B.x0 - 0.45, B.y0 - 0.45, B.x1 + 0.45, B.y1 + 0.45, 2.8, '#f3f1ea');
  ctx.fillStyle = PAT.grain;
  ctx.fillRect(rf[0], rf[1], rf[2], rf[3]);
  ctx.strokeStyle = 'rgba(120,116,104,0.5)';
  ctx.lineWidth = 0.04;
  ctx.strokeRect(rf[0] + 0.14, rf[1] + 0.14, rf[2] - 0.28, rf[3] - 0.28);
  liftedRect(B.x0 + 1.9, B.y0 + 1.2, B.x0 + 2.6, B.y0 + 1.9, 2.8, '#c9c6bc');
  liftedRect(B.x0 + 1.9, B.y0 + 1.2, B.x0 + 2.6, B.y0 + 1.9, 3.1, '#e2e0d8');

  const A = AUX;
  boxWalls(A, {
    w: [[0, 1, 0, 2.3, '#cbb893'], [0.29, 0.56, 0, 2.2, '#e9e6dc'], [0.31, 0.54, 0.1, 2.05, '#8d8a80'], [0.31, 0.54, 0.7, 0.78, '#e9e6dc'], [0.31, 0.54, 1.4, 1.48, '#e9e6dc'], [0.42, 0.435, 0.1, 2.05, '#e9e6dc'], [0.62, 0.7, 0.9, 1.8, '#6f8c8f'], [0.8, 0.9, 0.9, 1.8, '#6f8c8f'], [0, 1, 2.3, 2.8, '#7c654a']],
    s: [[0, 1, 0, 2.3, '#bfab85'], [0, 1, 2.3, 2.8, '#735d44']],
    n: [[0, 1, 0, 2.3, '#bfab85'], [0, 1, 2.3, 2.8, '#735d44']],
    e: [[0, 1, 0, 2.8, '#b7a37e']],
  });
  const ar = liftedRect(A.x0 - 0.15, A.y0 - 0.15, A.x1 + 0.15, A.y1 + 0.15, 2.8, '#b3a98f');
  liftedRect(A.x0 + 0.1, A.y0 + 0.1, A.x1 - 0.1, A.y1 - 0.1, 2.8, '#d5cfbf');
  ctx.fillStyle = PAT.grain;
  ctx.fillRect(ar[0], ar[1], ar[2], ar[3]);
  const fa = liftedRect(A.x0 - 0.15, A.y0 - 0.15, A.x0 + 0.55, A.y1 + 0.15, 2.8, '#7c654a');
  ctx.save();
  ctx.translate(fa[0] + fa[2] / 2, fa[1] + fa[3] / 2);
  ctx.rotate(Math.PI / 2);
  ctx.scale(1 / 50, -1 / 50);
  ctx.font = "800 19px 'Barlow Condensed', sans-serif";
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f1ecdf';
  ctx.fillText('PRIMEROS AUXILIOS', 0, 1);
  ctx.restore();
  liftedRect(A.x0 + 2.4, A.y0 + 2.2, A.x0 + 3.6, A.y0 + 3.2, 3.1, '#9c9482');

  const K = BOOTH;
  boxWalls(K, {
    w: [[0, 1, 0, 2.4, '#34453a'], [0.2, 0.8, 1, 1.9, '#8fa7a8']],
    s: [[0, 1, 0, 2.4, '#2d3c33'], [0.25, 0.75, 1, 1.9, '#7f9798']],
    n: [[0, 1, 0, 2.4, '#2d3c33']],
    e: [[0, 1, 0, 2.4, '#2a382f']],
  });
  liftedRect(K.x0 - 0.12, K.y0 - 0.12, K.x1 + 0.12, K.y1 + 0.12, 2.4, '#2b392f');
  liftedRect(K.x0, K.y0, K.x1, K.y1, 2.4, '#43574a');
}

function drawPeople(b) {
  for (const p of SCN.people) {
    if (p.y < b.y0 - 2 || p.y > b.y1 + 2) continue;
    const m = lift(p.x, p.y, 1.35), t = lift(p.x, p.y, 1.75);
    ctx.fillStyle = SHADE(0.3);
    ctx.beginPath();
    ctx.ellipse(p.x + SUN.x * 0.75, p.y + SUN.y * 0.75, 0.5, 0.16, Math.atan2(SUN.y, SUN.x), 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.translate(m[0], m[1]);
    ctx.rotate(p.a);
    ctx.fillStyle = p.vest ? '#20242e' : p.c;
    ctx.beginPath(); ctx.ellipse(0, 0, 0.3, 0.14, 0, 0, Math.PI * 2); ctx.fill();
    if (p.vest) {
      ctx.fillStyle = '#d2ee2c';
      rr(ctx, -0.2, -0.15, 0.4, 0.3, 0.1);
      ctx.fill();
      ctx.fillStyle = '#eef2f2';
      ctx.fillRect(-0.2, -0.03, 0.4, 0.05);
    }
    ctx.restore();
    circle(t[0], t[1], 0.125, p.hair);
    if (p.vest) circle(t[0], t[1], 0.06, 'rgba(255,255,255,0.18)');
  }
}

function drawLamps(b) {
  for (const l of SCN.lamps) {
    if (l.y < b.y0 - 6 || l.y > b.y1 + 6) continue;
    const t = lift(l.x, l.y, 3.3), hd = lift(l.x - 2.1, l.y, 3.3);
    circle(l.x, l.y, 0.14, '#4d5358');
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#8a9298';
    ctx.lineWidth = 0.13;
    ctx.beginPath(); ctx.moveTo(l.x, l.y); ctx.lineTo(t[0], t[1]); ctx.stroke();
    ctx.lineWidth = 0.08;
    ctx.beginPath(); ctx.moveTo(t[0], t[1]); ctx.lineTo(hd[0], hd[1]); ctx.stroke();
    ctx.lineCap = 'butt';
    ctx.fillStyle = '#c9cfd3';
    rr(ctx, hd[0] - 0.3, hd[1] - 0.11, 0.5, 0.22, 0.09);
    ctx.fill();
  }
  const s0 = [2.5, 44.2], s1 = lift(2.5, 44.2, 2.4);
  if (s0[1] > b.y0 - 4 && s0[1] < b.y1 + 4) {
    ctx.strokeStyle = '#7c8388';
    ctx.lineWidth = 0.07;
    ctx.beginPath(); ctx.moveTo(s0[0], s0[1]); ctx.lineTo(s1[0], s1[1]); ctx.stroke();
    ctx.save();
    ctx.translate(s1[0], s1[1]);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#1b1b1b';
    ctx.fillRect(-0.34, -0.34, 0.68, 0.68);
    ctx.fillStyle = '#f2c61c';
    ctx.fillRect(-0.3, -0.3, 0.6, 0.6);
    ctx.restore();
    ctx.fillStyle = '#1b1b1b';
    ctx.fillRect(s1[0] - 0.2, s1[1] - 0.05, 0.4, 0.1);
  }
}

function drawTreeShadows(b) {
  ctx.globalAlpha = 0.5;
  for (const t of trees) {
    if (t.y < b.y0 - 6 || t.y > b.y1 + 12) continue;
    const big = t.x > 0, k = big ? 8 : 4, s = t.r * (big ? 2.7 : 2.4);
    const set = big ? SPR.canopy : SPR.sparse;
    ctx.drawImage(set[Math.floor(t.t * set.length)].shadow, t.x + SUN.x * k - s / 2, t.y + SUN.y * k - s / 2, s, s);
  }
  ctx.globalAlpha = 1;
}

function drawTrees(b) {
  ctx.lineCap = 'round';
  for (const t of trees) {
    if (t.y < b.y0 - 6 || t.y > b.y1 + 6) continue;
    const big = t.x > 0, c = lift(t.x, t.y, 1.7), s = t.r * 2.25;
    const set = big ? SPR.canopy : SPR.sparse;
    circle(t.x, t.y, big ? 0.3 : 0.16, '#3d2f24');
    ctx.strokeStyle = '#5a4634';
    ctx.lineWidth = big ? 0.42 : 0.2;
    ctx.beginPath(); ctx.moveTo(t.x, t.y); ctx.lineTo(c[0], c[1]); ctx.stroke();
    ctx.drawImage(set[Math.floor(t.t * set.length)].img, c[0] - s / 2, c[1] - s / 2, s, s);
  }
  ctx.lineCap = 'butt';
}

function drawRope() {
  const cs = course.cones.filter(c => c.idx >= 0);
  const pts = [], sh = [];
  for (let i = 0; i < cs.length - 1; i++) {
    const a = cs[i], c = cs[i + 1], ha = a.knocked ? 0.08 : 0.6, hc = c.knocked ? 0.08 : 0.6;
    for (let j = i ? 1 : 0; j <= 10; j++) {
      const u = j / 10, sag = Math.pow(Math.abs(2 * u - 1), 2.2);
      const h = 0.03 + (ha + (hc - ha) * u - 0.03) * sag;
      const x = a.x + (c.x - a.x) * u, y = a.y + (c.y - a.y) * u;
      pts.push(lift(x, y, h));
      sh.push([x + SUN.x * h, y + SUN.y * h]);
    }
  }
  const line = (list, color, w) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.beginPath();
    list.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
    ctx.stroke();
  };
  ctx.lineJoin = 'round';
  line(sh, SHADE(0.25), 0.04);
  line(pts, '#d8352c', 0.04);
}

function drawCone(c, sil) {
  if (sil) { circle(c.x, c.y, 0.22, sil); return; }
  if (!c.knocked) {
    ctx.fillStyle = SHADE(0.3);
    ctx.beginPath();
    ctx.moveTo(c.x + 0.16, c.y - 0.2); ctx.lineTo(c.x - 0.2, c.y + 0.14); ctx.lineTo(c.x + SUN.x * 0.95, c.y + SUN.y * 0.95);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#15161a';
    rr(ctx, c.x - 0.19, c.y - 0.19, 0.38, 0.38, 0.06);
    ctx.fill();
    ctx.fillStyle = '#2b2d33';
    rr(ctx, c.x - 0.16, c.y - 0.16, 0.32, 0.32, 0.05);
    ctx.fill();
    for (let i = 0; i <= 14; i++) {
      const u = i / 14, q = lift(c.x, c.y, 0.03 + u * 0.67);
      const white = (u > 0.3 && u < 0.5) || (u > 0.66 && u < 0.82);
      circle(q[0], q[1], 0.155 - u * 0.125, white ? '#f5f2ea' : i === 14 ? '#ffa273' : u < 0.12 ? '#e24a12' : '#ff5f20');
    }
  } else {
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(c.rot);
    ctx.fillStyle = SHADE(0.25);
    ctx.beginPath();
    ctx.moveTo(-0.12, -0.24); ctx.lineTo(0.58, -0.1); ctx.lineTo(0.58, -0.04); ctx.lineTo(-0.12, 0.1);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#1b1c20';
    rr(ctx, -0.19, -0.19, 0.12, 0.38, 0.03);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-0.07, -0.16); ctx.lineTo(0.62, -0.03); ctx.lineTo(0.62, 0.03); ctx.lineTo(-0.07, 0.16);
    ctx.closePath();
    ctx.fillStyle = '#ff5f20';
    ctx.fill();
    ctx.fillStyle = '#f5f2ea';
    ctx.beginPath();
    ctx.moveTo(0.15, -0.118); ctx.lineTo(0.29, -0.092); ctx.lineTo(0.29, 0.092); ctx.lineTo(0.15, 0.118);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0.4, -0.071); ctx.lineTo(0.5, -0.052); ctx.lineTo(0.5, 0.052); ctx.lineTo(0.4, 0.071);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    ctx.moveTo(-0.07, 0.03); ctx.lineTo(0.62, 0); ctx.lineTo(0.62, 0.03); ctx.lineTo(-0.07, 0.16);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

function drawBollard(o) {
  const w = Math.sin(performance.now() / 40) * o.wobble * 0.12;
  ctx.strokeStyle = SHADE(0.3);
  ctx.lineWidth = 0.09;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(o.x + SUN.x * 0.8, o.y + SUN.y * 0.8); ctx.stroke();
  ctx.lineCap = 'butt';
  circle(o.x, o.y, 0.14, '#9a7a10');
  circle(o.x, o.y, 0.12, '#e0b21c');
  for (let i = 0; i <= 10; i++) {
    const u = i / 10, q = lift(o.x + w * u, o.y, u * 0.75);
    const white = (u > 0.42 && u < 0.58) || (u > 0.72 && u < 0.88);
    circle(q[0], q[1], BOLLARD_R * (0.72 - u * 0.15), white ? '#f7f4e6' : i === 10 ? '#ffe37a' : '#f2c21b');
  }
}

function drawFences(sil) {
  course.fences.forEach((o, k) => {
    if (sil && sil.obj !== o) return;
    if (sil) { ctx.fillStyle = sil.color; ctx.fillRect(o.cx - o.hx - 0.05, o.cy - 0.12, o.hx * 2 + 0.1, 0.24); return; }
    const x0 = o.cx - o.hx, x1 = o.cx + o.hx, y = o.cy, H = 1.1;
    ctx.fillStyle = SHADE(0.2);
    ctx.beginPath();
    ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.lineTo(x1 + SUN.x * H, y + SUN.y * H); ctx.lineTo(x0 + SUN.x * H, y + SUN.y * H);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#3f4d42';
    for (const fxx of [x0 + 0.12, x1 - 0.12]) { rr(ctx, fxx - 0.05, y - 0.3, 0.1, 0.6, 0.04); ctx.fill(); }
    wallQuad(x0, y, x1, y, 0.08, H, 'rgba(150,165,150,0.2)');
    ctx.strokeStyle = '#8c9a8d';
    ctx.lineWidth = 0.028;
    ctx.beginPath();
    for (let i = 1; i < 12; i++) {
      const x = x0 + (x1 - x0) * i / 12, q = lift(x, y, H);
      ctx.moveTo(x, y); ctx.lineTo(q[0], q[1]);
    }
    ctx.stroke();
    const t0 = lift(x0, y, H), t1 = lift(x1, y, H);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#66756a';
    ctx.lineWidth = o.hy * 2 + 0.02;
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
    ctx.strokeStyle = '#b7c3b6';
    ctx.lineWidth = 0.07;
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(t0[0], t0[1]); ctx.lineTo(t1[0], t1[1]); ctx.lineTo(x1, y); ctx.stroke();
    ctx.lineCap = 'butt';
    if (k < 3) {
      wallQuad(o.cx - 0.12, y, o.cx + 0.52, y, 0.3, 1.02, '#2c6a3c');
      const s = lift(o.cx + 0.2, y, 0.68);
      circle(s[0], s[1], 0.27, '#1f4f2c');
      circle(s[0], s[1], 0.235, '#f6f5ef');
      worldText(String(k + 1), s[0], s[1] - 0.02, 0.4, '#1d5a2e', false);
    }
  });
}

function drawBlocks(sil) {
  for (const o of course.blocks) {
    if (sil && sil.obj !== o) continue;
    if (sil) { ctx.fillStyle = sil.color; rr(ctx, o.cx - o.hx - 0.04, o.cy - o.hy - 0.04, o.hx * 2 + 0.08, o.hy * 2 + 0.08, 0.1); ctx.fill(); continue; }
    const x0 = o.cx - o.hx, y0 = o.cy - o.hy, w = o.hx * 2, h = o.hy * 2;
    boxShadow({ x0: x0 + 0.04, y0: y0 + 0.04, x1: x0 + w - 0.04, y1: y0 + h - 0.04, h: 0.8 }, 0.3);
    const lo = o.red ? [132, 26, 26] : [160, 159, 152], hi = o.red ? [228, 70, 70] : [246, 245, 240];
    for (let i = 0; i <= 10; i++) {
      const u = i / 10, a = lift(x0 + u * 0.07, y0 + u * 0.09, u * 0.8), c = lift(x0 + w - u * 0.07, y0 + h - u * 0.09, u * 0.8);
      ctx.fillStyle = `rgb(${lo.map((v, k) => Math.round(v + (hi[k] - v) * u * u)).join(',')})`;
      rr(ctx, a[0], a[1], c[0] - a[0], c[1] - a[1], 0.09);
      ctx.fill();
    }
    const a = lift(x0 + 0.07, y0 + 0.09, 0.8), c = lift(x0 + w - 0.07, y0 + h - 0.09, 0.8), tw = c[0] - a[0], th = c[1] - a[1];
    ctx.fillStyle = o.red ? 'rgba(90,10,10,0.35)' : 'rgba(0,0,0,0.13)';
    rr(ctx, a[0] + tw * 0.12, a[1] + th * 0.36, tw * 0.76, th * 0.28, 0.04);
    ctx.fill();
    ctx.fillStyle = o.red ? 'rgba(255,255,255,0.3)' : 'rgba(255,255,255,0.7)';
    ctx.fillRect(a[0] + tw * 0.08, a[1] + th * 0.78, tw * 0.84, th * 0.08);
    circle(a[0] + tw * 0.5, a[1] + th * 0.5, 0.045, o.red ? '#f4d9d9' : '#e2622a');
  }
}

const CAR_ART = (function buildCarArt() {
  const hw = CAR.hw, y0 = -CAR.rearOH, y1 = y0 + CAR.length;
  const P = fn => { const p = new Path2D(); fn(p); return p; };
  const sym = (start, cmds) => {
    const segs = [], pts = [start];
    let cur = start;
    for (const c of cmds) {
      let s;
      if (c.length === 2) s = [cur[0], cur[1], c[0], c[1], c[0], c[1]];
      else if (c.length === 4) s = [cur[0] + (c[0] - cur[0]) * 2 / 3, cur[1] + (c[1] - cur[1]) * 2 / 3, c[2] + (c[0] - c[2]) * 2 / 3, c[3] + (c[1] - c[3]) * 2 / 3, c[2], c[3]];
      else s = c;
      segs.push(s);
      cur = [s[4], s[5]];
      pts.push(cur);
    }
    const p = new Path2D();
    p.moveTo(start[0], start[1]);
    for (const s of segs) p.bezierCurveTo(s[0], s[1], s[2], s[3], s[4], s[5]);
    for (let i = segs.length - 1; i >= 0; i--) p.bezierCurveTo(-segs[i][2], segs[i][3], -segs[i][0], segs[i][1], -pts[i][0], pts[i][1]);
    p.closePath();
    return p;
  };
  const body = sym([0, y0], [[0.5, y0], [0.76, y0, 0.84, y0 + 0.12, 0.855, y0 + 0.45], [0.865, 0, hw, 0.1, hw, 0.5], [hw, 2.3], [hw, 2.78, 0.85, 3.02, 0.76, 3.2], [0.64, 3.36, 0.4, y1, 0, y1]]);
  const glass = sym([0, 2.4], [[0.4, 2.39, 0.69, 2.25], [0.77, 2.05, 0.79, 1.85, 0.79, 1.55], [0.785, 0.1], [0.78, -0.22, 0.72, -0.42, 0.6, -0.48], [0.3, -0.54, 0, -0.54]]);
  const windshield = sym([0, 2.37], [[0.38, 2.36, 0.655, 2.22], [0.55, 1.5], [0.3, 1.58, 0, 1.58]]);
  const rearGlass = sym([0, -0.06], [[0.3, -0.06, 0.52, -0.12], [0.57, -0.45], [0.3, -0.51, 0, -0.51]]);
  const roof = sym([0, 1.56], [[0.3, 1.56, 0.56, 1.47], [0.61, 1.1, 0.61, 0.5, 0.59, 0.1], [0.58, -0.06, 0.52, -0.1], [0.3, -0.045, 0, -0.045]]);
  const cPillar = P(p => {
    p.moveTo(0.57, 0.32);
    p.lineTo(0.8, 0.22);
    p.bezierCurveTo(0.79, -0.2, 0.73, -0.4, 0.6, -0.49);
    p.lineTo(0.55, -0.42);
    p.lineTo(0.5, -0.1);
    p.closePath();
  });
  const aPillar = P(p => {
    p.moveTo(0.63, 2.26); p.lineTo(0.71, 2.22); p.lineTo(0.6, 1.47); p.lineTo(0.53, 1.5);
    p.closePath();
  });
  const hoodLine = P(p => {
    p.moveTo(0.74, 2.2);
    p.bezierCurveTo(0.74, 2.7, 0.66, 3.05, 0.5, 3.24);
  });
  const hoodCrease = P(p => {
    p.moveTo(0.4, 2.42);
    p.bezierCurveTo(0.4, 2.8, 0.34, 3.1, 0.24, 3.3);
  });
  const headlight = P(p => {
    p.moveTo(0.36, 3.33);
    p.quadraticCurveTo(0.62, 3.28, 0.76, 3.13);
    p.lineTo(0.82, 2.92);
    p.quadraticCurveTo(0.7, 3.08, 0.52, 3.2);
    p.closePath();
  });
  const tail = P(p => {
    p.moveTo(0.4, y0 + 0.02);
    p.lineTo(0.56, y0 + 0.02);
    p.bezierCurveTo(0.76, y0 + 0.04, 0.83, y0 + 0.16, 0.845, y0 + 0.4);
    p.quadraticCurveTo(0.77, y0 + 0.2, 0.62, y0 + 0.14);
    p.lineTo(0.4, y0 + 0.12);
    p.closePath();
  });
  const mirror = P(p => {
    p.moveTo(0.8, 2.2);
    p.lineTo(0.98, 2.15);
    p.quadraticCurveTo(1.04, 2.1, 1.02, 2.02);
    p.lineTo(0.86, 2.0);
    p.lineTo(0.8, 2.06);
    p.closePath();
  });
  const paint = ctx.createLinearGradient(-hw, 0, hw, 0);
  [[0, '#12357f'], [0.1, '#2053b6'], [0.35, '#2f6cd8'], [0.62, '#4a8cf2'], [0.8, '#3273e0'], [0.93, '#2459c2'], [1, '#163f95']].forEach(q => paint.addColorStop(q[0], q[1]));
  const roofPaint = ctx.createLinearGradient(-0.6, 0, 0.6, 0);
  [[0, '#2050b2'], [0.25, '#3472de'], [0.58, '#6aa6ff'], [0.72, '#4f8ff5'], [1, '#2a62cc']].forEach(q => roofPaint.addColorStop(q[0], q[1]));
  const sheen = ctx.createLinearGradient(0, y0, 0, y1);
  sheen.addColorStop(0, 'rgba(0,10,40,0.3)');
  sheen.addColorStop(0.25, 'rgba(0,10,40,0)');
  sheen.addColorStop(0.72, 'rgba(255,255,255,0)');
  sheen.addColorStop(0.88, 'rgba(255,255,255,0.2)');
  sheen.addColorStop(1, 'rgba(0,10,40,0.18)');
  const screen = ctx.createLinearGradient(0, 1.5, 0, 2.4);
  screen.addColorStop(0, '#141d28');
  screen.addColorStop(1, '#4b6a88');
  const rearScreen = ctx.createLinearGradient(0, -0.05, 0, -0.52);
  rearScreen.addColorStop(0, '#16202b');
  rearScreen.addColorStop(1, '#3c566e');
  return { body, glass, windshield, rearGlass, roof, cPillar, aPillar, hoodLine, hoodCrease, headlight, tail, mirror, paint, roofPaint, sheen, screen, rearScreen };
})();

function drawCar(sil) {
  const f = fwd(car.h), r = rgt(car.h), A = CAR_ART;
  ctx.save();
  ctx.transform(r.x, r.y, f.x, f.y, car.x, car.y);
  const hw = CAR.hw, y0 = -CAR.rearOH, len = CAR.length, L = CAR.wheelbase, y1 = y0 + len;
  if (sil) {
    ctx.fillStyle = sil;
    rr(ctx, -hw - 0.04, y0 - 0.04, CAR.width + 0.08, len + 0.08, 0.36);
    ctx.fill();
    ctx.restore();
    return;
  }
  const both = fn => { fn(); ctx.save(); ctx.scale(-1, 1); fn(); ctx.restore(); };
  const sx = SUN.x * 0.34, sy = SUN.y * 0.34;
  ctx.drawImage(SPR.carShadow, -hw - 0.32 + sx * r.x + sy * r.y, y0 - 0.32 + sx * f.x + sy * f.y, CAR.width + 0.64, len + 0.64);
  const tire = (x, y, a, overlay) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-a);
    rr(ctx, -CAR.tireW / 2, -CAR.tireL / 2, CAR.tireW, CAR.tireL, 0.06);
    if (overlay) {
      ctx.fillStyle = 'rgba(10,11,14,0.4)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 0.02;
      ctx.stroke();
    } else {
      ctx.fillStyle = '#0b0c0f';
      ctx.fill();
    }
    ctx.restore();
  };
  const tx = CAR.track / 2;
  const tires = overlay => { tire(-tx, 0, 0, overlay); tire(tx, 0, 0, overlay); tire(-tx, L, car.delta, overlay); tire(tx, L, car.delta, overlay); };
  tires(false);
  const braking = input.brake > 0.05 && car.gear !== 'P', reversing = car.gear === 'R';
  both(() => { ctx.fillStyle = '#0c1326'; ctx.fill(A.mirror); });
  ctx.fillStyle = A.paint;
  ctx.fill(A.body);
  ctx.fillStyle = A.sheen;
  ctx.fill(A.body);
  ctx.strokeStyle = 'rgba(5,12,36,0.6)';
  ctx.lineWidth = 0.025;
  ctx.stroke(A.body);
  ctx.fillStyle = '#0a0f16';
  ctx.fill(A.glass);
  ctx.fillStyle = A.screen;
  ctx.fill(A.windshield);
  ctx.fillStyle = A.rearScreen;
  ctx.fill(A.rearGlass);
  both(() => {
    ctx.strokeStyle = 'rgba(6,16,48,0.45)';
    ctx.lineWidth = 0.022;
    ctx.stroke(A.hoodLine);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 0.03;
    ctx.stroke(A.hoodCrease);
    ctx.fillStyle = '#1d2a38';
    ctx.fillRect(0.63, 0.36, 0.13, 0.5);
    ctx.fillRect(0.63, 0.94, 0.14, 0.5);
    ctx.fillStyle = A.paint;
    ctx.fill(A.cPillar);
    ctx.fill(A.aPillar);
    ctx.fillStyle = '#2a63cc';
    rr(ctx, 0.85, 2.03, 0.17, 0.13, 0.05);
    ctx.fill();
    ctx.fillStyle = '#10141b';
    ctx.fill(A.headlight);
    ctx.fillStyle = '#eaf3ff';
    ctx.beginPath();
    ctx.moveTo(0.42, 3.3); ctx.quadraticCurveTo(0.62, 3.25, 0.74, 3.12); ctx.lineTo(0.77, 3.02); ctx.quadraticCurveTo(0.66, 3.12, 0.52, 3.2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = braking ? '#ff3a30' : '#8f1420';
    ctx.fill(A.tail);
  });
  ctx.fillStyle = A.roofPaint;
  ctx.fill(A.roof);
  ctx.fillStyle = 'rgba(255,255,255,0.13)';
  ctx.beginPath();
  ctx.moveTo(-0.42, 1.6); ctx.lineTo(-0.2, 1.6); ctx.lineTo(0.12, 2.36); ctx.lineTo(-0.2, 2.37);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#0a0d12';
  ctx.beginPath();
  ctx.moveTo(-0.34, y1 - 0.07); ctx.quadraticCurveTo(0, y1 - 0.01, 0.34, y1 - 0.07); ctx.lineTo(0.3, y1 - 0.15); ctx.quadraticCurveTo(0, y1 - 0.1, -0.3, y1 - 0.15);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(-0.4, y0 + 0.02, 0.8, 0.085);
  circle(0, y1 - 0.09, 0.035, '#cfd6de');
  ctx.fillStyle = '#0d1422';
  rr(ctx, -0.035, 0.0, 0.07, 0.2, 0.03);
  ctx.fill();
  ctx.fillStyle = 'rgba(6,16,48,0.5)';
  ctx.fillRect(-0.5, -0.1, 1.0, 0.03);
  both(() => {
    ctx.fillStyle = reversing ? '#ffffff' : '#aeb4bb';
    rr(ctx, 0.24, y0 + 0.025, 0.13, 0.075, 0.02);
    ctx.fill();
  });
  if (braking) {
    ctx.drawImage(SPR.glowRed, -1.2, y0 - 0.55, 1.0, 1.0);
    ctx.drawImage(SPR.glowRed, 0.2, y0 - 0.55, 1.0, 1.0);
  }
  if (reversing) {
    ctx.drawImage(SPR.glowWhite, -0.6, y0 - 0.3, 0.6, 0.6);
    ctx.drawImage(SPR.glowWhite, 0, y0 - 0.3, 0.6, 0.6);
  }
  if (settings.aids) { tire(-tx, L, car.delta, true); tire(tx, L, car.delta, true); }
  ctx.restore();
}

function predictPath(dir, len) {
  const s = { x: car.x, y: car.y, h: car.h }, ds = 0.15, k = Math.tan(car.delta) / CAR.wheelbase;
  const lf = dir > 0 ? CAR.wheelbase + CAR.frontOH : -CAR.rearOH;
  const out = { l: [], r: [] };
  for (let d = 0; d <= len; d += ds) {
    out.l.push(carPoint(lf, -CAR.hw, s));
    out.r.push(carPoint(lf, CAR.hw, s));
    const f = fwd(s.h);
    s.x += f.x * ds * dir; s.y += f.y * ds * dir; s.h += k * ds * dir;
  }
  return out;
}

function drawAids() {
  const dir = dirOf(car.gear);
  if (!settings.aids || !dir) return;
  const p = predictPath(dir, 6);
  ctx.setLineDash([0.25, 0.2]);
  ctx.lineWidth = 0.06;
  ctx.strokeStyle = dir > 0 ? 'rgba(120,200,255,0.7)' : 'rgba(255,220,120,0.8)';
  for (const side of [p.l, p.r]) {
    ctx.beginPath();
    side.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

function drawTracks() {
  const t = fx.tracks;
  if (t.length < 2) return;
  ctx.strokeStyle = 'rgba(12,13,16,0.17)';
  ctx.lineWidth = 0.17;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let s = 0; s < 2; s++) {
    let prev = null;
    for (const p of t) {
      const q = p[s];
      if (prev && Math.hypot(q.x - prev.x, q.y - prev.y) < 0.6) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y);
      prev = q;
    }
  }
  ctx.stroke();
  ctx.lineCap = 'butt';
}

function render() {
  const hudBottom = $('#objRow').getBoundingClientRect().bottom;
  const ctrlTop = (replay.on ? $('#replay') : $('#controls')).getBoundingClientRect().top;
  const availH = Math.max(160, ctrlTop - hudBottom);
  const base = Math.min(innerWidth / 13, availH / 12);
  ppm = base * cam.zoom * (1 + fx.punch) * (1 - 0.12 * cam.split) * dpr;
  const freeW = innerWidth - rearBoxWidth() - 14;
  anchor = { x: (innerWidth / 2 + (freeW / 2 - innerWidth / 2) * cam.split) * dpr, y: (hudBottom + availH * 0.55) * dpr };
  shakeOff = { x: (Math.random() - 0.5) * fx.shake * dpr, y: (Math.random() - 0.5) * fx.shake * dpr };

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#65873f';
  ctx.fillRect(0, 0, cv.width, cv.height);
  applyWorld();
  const b = viewBounds();

  if (!GROUND.off) {
    ctx.save();
    try { drawGroundCached(b, base * cam.zoom * dpr); } catch (err) {
      GROUND.off = true;
      for (const c of GROUND.cells.values()) { c.width = 0; c.height = 0; }
      GROUND.cells.clear();
      GROUND.pool = [];
      window.__errors = (window.__errors || []).concat(`fondo: ${err.message}`);
    }
    ctx.restore();
  }
  if (GROUND.off) drawGround(b);
  drawBays();
  drawTracks();
  if (replay.on) drawReplayPath(); else drawAids();
  drawRope();
  drawFences();
  drawBlocks();
  for (const c of course.cones) drawCone(c);
  for (const o of course.bollards) drawBollard(o);
  drawCar();
  drawTreeShadows(b);
  drawPeople(b);
  drawBuildings();
  drawLamps(b);
  drawTrees(b);

  for (const p of fx.particles) {
    ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  }
  ctx.globalAlpha = 1;
  for (const p of fx.popups) {
    ctx.globalAlpha = clamp(1.3 - p.t, 0, 1);
    worldText(p.text, p.x, p.y + p.t * 1.2, 0.75 + (p.t < 0.12 ? (0.12 - p.t) * 4 : 0), p.color, false);
  }
  ctx.globalAlpha = 1;

  if (replay.on) drawReplayMark();
  if (fx.flash > 0) drawImpactFrame();
  if (fx.glow > 0) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = `rgba(255,255,240,${fx.glow * 0.45})`;
    ctx.fillRect(0, 0, cv.width, cv.height);
  }
}

function drawImpactFrame() {
  const inv = fx.flash === 3;
  const bg = inv ? '#ffffff' : '#000000', fg = inv ? '#000000' : '#ffffff';
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 0.94;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.globalAlpha = 1;
  applyWorld();
  drawCar(fg);
  const o = fx.flashObj;
  if (o && o.id && o.id.startsWith('cone')) drawCone(o, '#ff3b3b');
  else if (o && o.id && o.id.startsWith('fence')) drawFences({ obj: o, color: '#ff3b3b' });
  else if (o && o.id && o.id.startsWith('block')) drawBlocks({ obj: o, color: '#ff3b3b' });
  else if (o && o.id && o.id.startsWith('bollard')) circle(o.x, o.y, 0.2, '#ff3b3b');
  else if (o === 'curb') {
    ctx.fillStyle = '#ff3b3b';
    const x = fx.flashPt.x > ROAD.mid ? 0 : ROAD.left - 0.2;
    ctx.fillRect(x, fx.flashPt.y - 3, 0.2, 6);
  }
  const p = worldToScreen(fx.flashPt);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.strokeStyle = inv ? '#000' : '#fff';
  ctx.lineWidth = 3 * dpr;
  ctx.beginPath();
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + Math.random() * 0.2;
    const r0 = (18 + Math.random() * 10) * dpr, r1 = (60 + Math.random() * 70) * dpr;
    ctx.moveTo(p.x + Math.cos(a) * r0, p.y + Math.sin(a) * r0);
    ctx.lineTo(p.x + Math.cos(a) * r1, p.y + Math.sin(a) * r1);
  }
  ctx.stroke();
  ctx.fillStyle = '#ff3b3b';
  ctx.beginPath();
  ctx.arc(p.x, p.y, 12 * dpr, 0, Math.PI * 2);
  ctx.fill();
  fx.flash--;
}

function rearVisible() {
  if (!game.running || replay.on) return false;
  if (settings.rear === 'always') return true;
  if (settings.rear === 'never') return false;
  return car.gear === 'R';
}

function renderRear() {
  const box = $('#rearcam');
  const vis = rearVisible();
  if (box.hidden === vis) box.hidden = !vis;
  if (!vis) return;
  box.style.top = `${$('#objRow').getBoundingClientRect().bottom + 6}px`;
  const cw = Math.round(box.clientWidth * dpr), ch = Math.round(box.clientHeight * dpr);
  if (rcv.width !== cw || rcv.height !== ch) { rcv.width = cw; rcv.height = ch; }
  const g = rctx, W = cw, H = ch;
  const p = 30 * DEG, cp = Math.cos(p), sp = Math.sin(p), Hc = 0.95;
  const F = (W / 2) / Math.tan(62 * DEG), cx = W / 2, cy = H * 0.34;
  const f = fwd(car.h), r = rgt(car.h), camF = -CAR.rearOH, ZN = 0.08;
  const C = (wx, wy, h = 0) => {
    const dx = wx - car.x, dy = wy - car.y;
    const lf = dx * f.x + dy * f.y, lr = dx * r.x + dy * r.y;
    const b = camF - lf, dh = Hc - h;
    return { x: lr, z: b * cp + dh * sp, v: dh * cp - b * sp };
  };
  const P = c => [cx + c.x * F / c.z, cy + c.v * F / c.z];
  const lerpC = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, v: a.v + (b.v - a.v) * t });
  const clip = cs => {
    const out = [];
    for (let i = 0; i < cs.length; i++) {
      const a = cs[i], b = cs[(i + 1) % cs.length];
      const ia = a.z >= ZN, ib = b.z >= ZN;
      if (ia) out.push(a);
      if (ia !== ib) out.push(lerpC(a, b, (ZN - a.z) / (b.z - a.z)));
    }
    return out;
  };
  const poly = (cs, fill) => {
    const k = clip(cs);
    if (k.length < 3) return;
    g.beginPath();
    k.forEach((c, i) => { const [x, y] = P(c); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    g.closePath();
    g.fillStyle = fill;
    g.fill();
  };
  const seg = (a, b, color, w) => {
    if (a.z < ZN && b.z < ZN) return;
    if (a.z < ZN) a = lerpC(a, b, (ZN - a.z) / (b.z - a.z));
    if (b.z < ZN) b = lerpC(b, a, (ZN - b.z) / (a.z - b.z));
    const [x1, y1] = P(a), [x2, y2] = P(b);
    g.strokeStyle = color; g.lineWidth = w;
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
  };
  const quad = (x0, y0, x1, y1, h = 0) => [C(x0, y0, h), C(x1, y0, h), C(x1, y1, h), C(x0, y1, h)];

  const hy = cy - F * Math.tan(p);
  const sky = g.createLinearGradient(0, 0, 0, hy);
  sky.addColorStop(0, '#cfdade');
  sky.addColorStop(0.65, '#b3c3b4');
  sky.addColorStop(1, '#5f7d4a');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, hy + 1);
  const tarmac = g.createLinearGradient(0, hy, 0, H);
  tarmac.addColorStop(0, '#6a7c58');
  tarmac.addColorStop(0.05, '#66686c');
  tarmac.addColorStop(1, '#7b7d81');
  g.fillStyle = tarmac;
  g.fillRect(0, hy, W, H - hy);

  const Y0 = car.y - 45, Y1 = car.y + 45, LL = ROAD.left;
  const WHITE = '#e9e7df', YEL = '#e8b31f';
  poly(quad(LL, Y0, ROAD.center, Y1), 'rgba(8,10,18,0.07)');
  poly(quad(ROAD.parkLine, Y0, 0, Y1), 'rgba(210,204,190,0.2)');
  for (let y = Math.floor((car.y - 22) / 4.5) * 4.5; y < car.y + 22; y += 4.5) poly(quad(ROAD.parkLine, y, 0, y + 0.05), 'rgba(24,24,28,0.3)');
  poly(quad(0.2, Y0, SIDE.walk, Y1), '#cbc6b9');
  poly(quad(SIDE.walk, Y0, SIDE.cob, Y1), '#8f8a80');
  for (let y = Math.floor((car.y - 14) / 0.5) * 0.5; y < car.y + 14; y += 0.5) poly(quad(SIDE.walk, y, SIDE.cob, y + 0.06), 'rgba(40,36,30,0.3)');
  poly(quad(SIDE.cob, Y0, SIDE.kerb, Y1), '#a8a396');
  poly(quad(SIDE.kerb, Y0, 30, Y1), '#6f9148');
  poly(quad(SIDE.kerb, Y0, SIDE.kerb + 1.1, Y1), 'rgba(150,126,92,0.55)');
  poly(quad(-40, Y0, LL - 0.2, Y1), '#6f9148');
  poly(quad(LL - 12.2, Y0, LL - 3, Y1), '#77797c');
  for (const o of [BATH, AUX]) poly(quad(SIDE.kerb, o.y0 - 0.7, o.x1 + 0.6, o.y1 + 0.7), '#c4bfb2');
  for (const t of trees) {
    if (t.x < 0 || Math.abs(t.y - car.y) > 34) continue;
    const sx = t.x + SUN.x * 8, sy = t.y + SUN.y * 8, pts = [];
    for (let i = 0; i < 10; i++) pts.push(C(sx + Math.cos(i * 0.628) * t.r * 1.25, sy + Math.sin(i * 0.628) * t.r * 1.25, 0));
    poly(pts, 'rgba(8,10,18,0.17)');
  }
  poly(quad(ROAD.parkLine - 0.06, Y0, ROAD.parkLine + 0.06, Y1), WHITE);
  for (let y = Math.floor(Y0 / 8) * 8; y < Y1; y += 8) poly(quad(ROAD.center - 0.06, y, ROAD.center + 0.06, y + 3.5), WHITE);
  for (const [ax, ay] of ARROWS) {
    if (Math.abs(ay - car.y) > 40) continue;
    poly(quad(ax - 0.09, ay, ax + 0.09, ay + 2), WHITE);
    poly([C(ax - 0.4, ay + 2, 0), C(ax + 0.4, ay + 2, 0), C(ax, ay + 3.2, 0)], WHITE);
  }
  poly(quad(-2.6, REV_LINE - 0.08, 0, REV_LINE + 0.08), WHITE);
  const L = course.L;
  poly(quad(-BAY_DEPTH - 0.05, PARK_Y0, -BAY_DEPTH + 0.05, PARK_Y0 + 3 * L), YEL);
  for (let k = 0; k <= 3; k++) poly(quad(-BAY_DEPTH, PARK_Y0 + k * L - 0.05, 0, PARK_Y0 + k * L + 0.05), YEL);
  poly([C(0, Y0, 0), C(0, Y1, 0), C(0, Y1, 0.14), C(0, Y0, 0.14)], '#a47a12');
  poly(quad(0, Y0, 0.2, Y1, 0.14), YEL);
  poly([C(LL, Y0, 0), C(LL, Y1, 0), C(LL, Y1, 0.14), C(LL, Y0, 0.14)], '#a47a12');
  poly(quad(LL - 0.2, Y0, LL, Y1, 0.14), YEL);

  const items = [];
  for (const c of course.cones) {
    const z = C(c.x, c.y, 0).z;
    if (z > 0.15 && z < 40) items.push({ z, draw: () => rearCone(c) });
  }
  for (const b of course.bollards) {
    const z = C(b.x, b.y, 0).z;
    if (z > 0.15 && z < 40) items.push({ z, draw: () => {
      const a = C(b.x, b.y, 0), t = C(b.x, b.y, 0.75);
      if (a.z < 0.15 || t.z < 0.15) return;
      const [ax, ay] = P(a), [tx, ty] = P(t);
      g.strokeStyle = '#f2c21b'; g.lineWidth = Math.max(2, 0.09 * F / a.z);
      g.beginPath(); g.moveTo(ax, ay); g.lineTo(tx, ty); g.stroke();
    } });
  }
  for (const o of course.fences) {
    const z = C(o.cx, o.cy, 0.5).z;
    if (z > -1 && z < 40) items.push({ z, draw: () => rearFence(o) });
  }
  for (const o of course.blocks) {
    const z = C(o.cx, o.cy, 0.4).z;
    if (z > -1 && z < 40) items.push({ z, draw: () => rearBlock(o) });
  }
  for (const t of trees) {
    const z = C(t.x, t.y, 0).z;
    if (z > 0.6 && z < 45) items.push({ z, draw: () => rearTree(t) });
  }
  for (const l of SCN.lamps) {
    const a = C(l.x, l.y, 0), t = C(l.x, l.y, 7);
    if (a.z > 0.6 && a.z < 45 && t.z > 0.6) items.push({ z: a.z, draw: () => seg(a, t, '#8a9298', Math.max(1.5, 0.13 * F / a.z)) });
  }
  items.push({ z: C(BATH.x0, (BATH.y0 + BATH.y1) / 2, 1).z, draw: () => rearBox(BATH, '#dcd5c6', '#c5bfb2', '#f3f1ea', BATH_WEST) });
  items.push({ z: C(AUX.x0, (AUX.y0 + AUX.y1) / 2, 1).z, draw: () => rearBox(AUX, '#cbb893', '#b7a37e', '#d5cfbf', [[0, 1, 2.3, 2.8, '#7c654a'], [0.3, 0.56, 0, 2.2, '#efede6']]) });
  items.push({ z: C(BOOTH.x0, (BOOTH.y0 + BOOTH.y1) / 2, 1).z, draw: () => rearBox(BOOTH, '#34453a', '#2d3c33', '#43574a') });
  items.sort((a, b) => b.z - a.z).forEach(i => i.draw());

  function rearTree(t) {
    const big = t.x > 0, a = C(t.x, t.y, 0), m = C(t.x, t.y, big ? 3 : 2.2), c = C(t.x, t.y, big ? 4.4 : 3);
    if (m.z < 0.6 || c.z < 0.6) return;
    seg(a, m, '#5a4634', Math.max(1.5, (big ? 0.4 : 0.18) * F / a.z));
    const [sx, sy] = P(c), r = t.r * (big ? 1.15 : 0.95) * F / c.z;
    const blob = (dx, dy, k, col) => { g.fillStyle = col; g.beginPath(); g.arc(sx + dx * r, sy + dy * r, r * k, 0, Math.PI * 2); g.fill(); };
    blob(0, 0, 1, '#2f5a26');
    blob(-0.45, 0.2, 0.62, '#2a5123');
    blob(0.5, 0.15, 0.6, '#33622a');
    blob(0.12, -0.22, 0.72, '#43782f');
    blob(0.3, -0.42, 0.42, '#5d9340');
  }
  function rearBox(o, wall, dark, top, west) {
    const { x0, y0, x1, y1, h } = o;
    const faces = [
      { pts: [C(x0, y0, 0), C(x1, y0, 0), C(x1, y0, h), C(x0, y0, h)], c: dark },
      { pts: [C(x0, y1, 0), C(x1, y1, 0), C(x1, y1, h), C(x0, y1, h)], c: dark },
      { pts: [C(x0, y0, 0), C(x0, y1, 0), C(x0, y1, h), C(x0, y0, h)], c: wall, west },
      { pts: [C(x1, y0, 0), C(x1, y1, 0), C(x1, y1, h), C(x1, y0, h)], c: wall },
      { pts: [C(x0, y0, h), C(x1, y0, h), C(x1, y1, h), C(x0, y1, h)], c: top },
    ];
    faces.forEach(fc => { fc.z = fc.pts.reduce((s, q) => s + q.z, 0) / 4; });
    faces.sort((a, b) => b.z - a.z).forEach(fc => {
      poly(fc.pts, fc.c);
      if (!fc.west) return;
      for (const [t0, t1, h0, h1, col] of fc.west) {
        const ya = y0 + (y1 - y0) * t0, yb = y0 + (y1 - y0) * t1;
        poly([C(x0, ya, h0), C(x0, yb, h0), C(x0, yb, h1), C(x0, ya, h1)], col);
      }
    });
  }

  function rearCone(c) {
    if (c.knocked) {
      const a = C(c.x, c.y, 0.15), b = C(c.x + Math.cos(c.rot) * 0.62, c.y + Math.sin(c.rot) * 0.62, 0.1);
      if (a.z < ZN || b.z < ZN) return;
      seg(a, b, '#ff5a1f', Math.max(2, 0.28 * F / a.z));
      return;
    }
    const b0 = C(c.x, c.y, 0), t0 = C(c.x, c.y, 0.7);
    if (b0.z < 0.15 || t0.z < 0.15) return;
    const [bx, by] = P(b0), [tx, ty] = P(t0);
    const wb = 0.17 * F / b0.z, wt = 0.03 * F / t0.z;
    g.fillStyle = '#1e1e1e';
    g.fillRect(bx - wb * 1.25, by - wb * 0.25, wb * 2.5, wb * 0.35);
    g.fillStyle = '#ff5a1f';
    g.beginPath(); g.moveTo(bx - wb, by); g.lineTo(bx + wb, by); g.lineTo(tx + wt, ty); g.lineTo(tx - wt, ty); g.closePath(); g.fill();
    const band = (t1, t2) => {
      const ya = by + (ty - by) * t1, yb = by + (ty - by) * t2;
      const wa = wb + (wt - wb) * t1, wbb = wb + (wt - wb) * t2;
      const xa = bx + (tx - bx) * t1, xb = bx + (tx - bx) * t2;
      g.fillStyle = '#f4f4f4';
      g.beginPath(); g.moveTo(xa - wa, ya); g.lineTo(xa + wa, ya); g.lineTo(xb + wbb, yb); g.lineTo(xb - wbb, yb); g.closePath(); g.fill();
    };
    band(0.32, 0.5);
    band(0.62, 0.74);
  }
  function rearFence(o) {
    const x0 = o.cx - o.hx, x1 = o.cx + o.hx, y = o.cy;
    poly([C(x0, y, 0.08), C(x1, y, 0.08), C(x1, y, 1.0), C(x0, y, 1.0)], 'rgba(160,172,160,0.18)');
    const col = '#b7c3b6';
    const w = 3 * dpr;
    seg(C(x0, y, 1.0), C(x1, y, 1.0), col, w);
    seg(C(x0, y, 0.1), C(x1, y, 0.1), col, w);
    for (let i = 0; i <= 9; i++) {
      const x = x0 + (x1 - x0) * i / 9;
      seg(C(x, y, 0.1), C(x, y, 1.0), col, i % 9 === 0 ? w : 1.5 * dpr);
    }
    const k = course.fences.indexOf(o);
    if (k < 3) {
      const a = C(o.cx + 0.2, y, 0.55);
      if (a.z > 0.3) {
        const [sx, sy] = P(a), s = 0.22 * F / a.z;
        g.fillStyle = '#f4f4f0';
        g.beginPath(); g.arc(sx, sy, s, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#1d5a2e';
        g.font = `800 ${s * 1.3}px 'Barlow Condensed', sans-serif`;
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(String(k + 1), sx, sy);
      }
    }
  }
  function rearBlock(o) {
    const x0 = o.cx - o.hx, x1 = o.cx + o.hx, y0 = o.cy - o.hy, y1 = o.cy + o.hy, h = 0.8;
    const base = o.red ? '#c22b2b' : '#d9d8d1', dark = o.red ? '#8e1d1d' : '#a9a8a1', top = o.red ? '#e24545' : '#f6f5f0';
    const faces = [
      { pts: [C(x0, y0, 0), C(x1, y0, 0), C(x1, y0, h), C(x0, y0, h)], c: base },
      { pts: [C(x0, y1, 0), C(x1, y1, 0), C(x1, y1, h), C(x0, y1, h)], c: base },
      { pts: [C(x0, y0, 0), C(x0, y1, 0), C(x0, y1, h), C(x0, y0, h)], c: dark },
      { pts: [C(x1, y0, 0), C(x1, y1, 0), C(x1, y1, h), C(x1, y0, h)], c: dark },
      { pts: [C(x0, y0, h), C(x1, y0, h), C(x1, y1, h), C(x0, y1, h)], c: top },
    ];
    faces.forEach(fc => { fc.z = fc.pts.reduce((s, q) => s + q.z, 0) / 4; });
    faces.sort((a, b) => b.z - a.z).forEach(fc => poly(fc.pts, fc.c));
  }

  const lw = (lf, lr) => {
    const q = carPoint(lf, lr);
    return C(q.x, q.y, 0);
  };
  const gw = 2.5 * dpr;
  const zones = [[0.2, 0.5, '#ff3b3b'], [0.5, 1.0, '#ffd21f'], [1.0, 2.5, '#3fd07f']];
  for (const [d0, d1, col] of zones) {
    for (const s of [-1, 1]) seg(lw(camF - d0, s * CAR.hw), lw(camF - d1, s * CAR.hw), col, gw);
    seg(lw(camF - d1, -CAR.hw), lw(camF - d1, -CAR.hw + 0.25), col, gw);
    seg(lw(camF - d1, CAR.hw), lw(camF - d1, CAR.hw - 0.25), col, gw);
  }
  if (Math.abs(car.delta) > 0.01) {
    const s = { x: 0, y: 0, h: 0 }, ds = 0.1, k = Math.tan(car.delta) / CAR.wheelbase;
    const lpts = [], rpts = [];
    for (let d = 0; d <= 3.2; d += ds) {
      const fh = fwd(s.h), rh = rgt(s.h);
      const bx = s.x - fh.x * CAR.rearOH, by = s.y - fh.y * CAR.rearOH;
      lpts.push(lw(by - rh.y * CAR.hw, bx - rh.x * CAR.hw));
      rpts.push(lw(by + rh.y * CAR.hw, bx + rh.x * CAR.hw));
      s.x -= fh.x * ds; s.y -= fh.y * ds; s.h -= k * ds;
    }
    for (const pts of [lpts, rpts]) for (let i = 1; i < pts.length; i++) seg(pts[i - 1], pts[i], 'rgba(90,200,255,0.9)', 2 * dpr);
  }

  const bump = g.createLinearGradient(0, H * 0.88, 0, H);
  bump.addColorStop(0, '#2c62c8');
  bump.addColorStop(0.35, '#17397f');
  bump.addColorStop(1, '#0c1326');
  g.fillStyle = bump;
  g.beginPath();
  g.ellipse(W / 2, H + H * 0.02, W * 0.62, H * 0.12, 0, Math.PI, 0);
  g.fill();
  const vig = g.createRadialGradient(W / 2, H * 0.5, H * 0.35, W / 2, H * 0.5, W * 0.72);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.42)');
  g.fillStyle = vig;
  g.fillRect(0, 0, W, H);

  if (fx.sensor < 1.5) {
    const lvl = fx.sensor < 0.3 ? 3 : fx.sensor < 0.7 ? 2 : 1;
    const cols = ['#3fd07f', '#ffd21f', '#ff3b3b'];
    for (let i = 0; i < lvl; i++) {
      g.strokeStyle = cols[i];
      g.lineWidth = 5 * dpr;
      g.beginPath();
      g.arc(W - 34 * dpr, 26 * dpr, (8 + i * 8) * dpr, Math.PI * 0.15, Math.PI * 0.85);
      g.stroke();
    }
    g.fillStyle = '#fff';
    g.font = `700 ${13 * dpr}px Barlow, sans-serif`;
    g.textAlign = 'right';
    g.fillText(cm(fx.sensor), W - 8 * dpr, 52 * dpr);
  }
  g.fillStyle = 'rgba(255,255,255,0.7)';
  g.font = `600 ${10 * dpr}px Barlow, sans-serif`;
  g.textAlign = 'center';
  g.fillText('Verifique el entorno del vehículo', W / 2, H - 6 * dpr);
}

function rearSensor() {
  if (car.gear !== 'R') return Infinity;
  const pts = [];
  for (let i = 0; i <= 4; i++) pts.push(carPoint(-CAR.rearOH, -CAR.hw + (CAR.width * i) / 4));
  pts.push(carPoint(-CAR.rearOH + 0.3, -CAR.hw), carPoint(-CAR.rearOH + 0.3, CAR.hw));
  const f = fwd(car.h);
  const behind = q => dot({ x: q.x - car.x, y: q.y - car.y }, f) < -CAR.rearOH + 0.35;
  let best = Infinity;
  for (const o of course.blocks.concat(course.fences)) {
    const B = boxObb(o);
    for (const p of pts) {
      const q = closestOnObb(p, B);
      if (behind(q)) best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y));
    }
  }
  for (const c of course.cones) {
    if (c.knocked || !behind(c)) continue;
    for (const p of pts) best = Math.min(best, Math.hypot(p.x - c.x, p.y - c.y) - CONE_R);
  }
  for (const c of course.bollards) {
    if (!behind(c)) continue;
    for (const p of pts) best = Math.min(best, Math.hypot(p.x - c.x, p.y - c.y) - BOLLARD_R);
  }
  return best;
}

function updateSensor(dt) {
  fx.sensor = rearSensor();
  if (fx.sensor >= 1.5 || game.paused) { fx.beepT = 0; return; }
  fx.beepT -= dt;
  if (fx.beepT <= 0) {
    sfx.beep();
    fx.beepT = fx.sensor < 0.3 ? 0.09 : 0.12 + (fx.sensor - 0.3) / 1.2 * 0.55;
  }
}

function updateFx(dt) {
  for (const p of fx.particles) {
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vx *= Math.exp(-dt * 4); p.vy *= Math.exp(-dt * 4);
    p.life -= dt;
  }
  fx.particles = fx.particles.filter(p => p.life > 0);
  for (const p of fx.popups) p.t += dt;
  for (const b of course.bollards) b.wobble = Math.max(0, b.wobble - dt * 1.5);
  fx.popups = fx.popups.filter(p => p.t < 1.3);
  for (const c of course.cones) {
    if (!c.knocked) continue;
    const sp = Math.hypot(c.vx, c.vy);
    if (sp > 0) {
      const ns = Math.max(0, sp - 5 * dt);
      c.vx *= ns / sp; c.vy *= ns / sp;
      c.x += c.vx * dt; c.y += c.vy * dt;
    }
    c.rot += c.spin * dt;
    c.spin *= Math.exp(-dt * 3);
  }
}

function updateInput(dt) {
  const k = input.keys;
  if (k.ArrowLeft) { car.wheel -= 380 * dt; input.centering = false; }
  if (k.ArrowRight) { car.wheel += 380 * dt; input.centering = false; }
  input.gasK = k.ArrowUp ? Math.min(1, Math.max(0.3, input.gasK + dt * 1.5)) : 0;
  input.brakeK = k.Space ? 1 : k.ArrowDown ? Math.min(1, Math.max(0.3, input.brakeK + dt * 1.8)) : 0;
  if (input.centering) {
    const s = 900 * dt;
    if (Math.abs(car.wheel) <= s) { car.wheel = 0; input.centering = false; } else car.wheel -= Math.sign(car.wheel) * s;
  }
  car.wheel = clamp(car.wheel, -CAR.wheelMax, CAR.wheelMax);
  input.gas = game.paused ? 0 : Math.max(input.gasP, input.gasK);
  input.brake = game.paused ? 0 : Math.max(input.brakeP, input.brakeK);
}

const FR = ['', '¼', '½', '¾'];
function wheelText(w) {
  const q = Math.round(w / 90);
  if (q === 0) return Math.abs(w) < 10 ? 'Volante al centro' : `Casi al centro (${w > 0 ? 'der.' : 'izq.'})`;
  const n = Math.abs(q), whole = Math.floor(n / 4), frac = FR[n % 4];
  const t = `${whole || ''}${frac}`;
  const side = q > 0 ? 'der.' : 'izq.';
  return Math.abs(w) >= CAR.wheelMax - 1 ? `A tope a la ${q > 0 ? 'derecha' : 'izquierda'}` : `${t} vuelta ${side}`;
}

let hudT = 0, lastWheel = null;
function updateHUD(dt) {
  if (lastWheel !== car.wheel) {
    $('#wheelSvg').style.transform = `rotate(${car.wheel}deg)`;
    $('#wheelLabel').textContent = wheelText(car.wheel);
    lastWheel = car.wheel;
  }
  $('#brake .fill').style.height = `${input.brake * 100}%`;
  $('#gas .fill').style.height = `${input.gas * 100}%`;
  hudT -= dt;
  if (hudT > 0 || !game.running) return;
  hudT = 0.1;
  const chips = [
    { text: `${Math.round(Math.abs(car.v) * 3.6)} km/h`, cls: '' },
    { text: car.gear, cls: 'gear' },
    ...STAGES[game.stage].chips(game.st),
  ];
  $('#chips').innerHTML = chips.map(c => `<span class="chip ${c.cls}">${c.text}</span>`).join('');
}

let last = performance.now(), acc = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  updateInput(dt);
  if (replay.on) {
    stepReplay(dt);
  } else if (replay.pending && fx.hitstop <= 0 && game.running && !game.paused) {
    startReplay();
  } else if (game.running && !game.paused) {
    if (fx.hitstop > 0) {
      fx.hitstop -= dt;
      acc = 0;
    } else {
      acc += dt;
      while (acc >= STEP) {
        physicsStep(STEP);
        acc -= STEP;
        if (fx.hitstop > 0) { acc = 0; break; }
      }
      if (!game.done && fx.hitstop <= 0 && STAGES[game.stage].update(game.st, dt)) completeStage();
      updateFx(dt);
      updateCamera(dt);
    }
    updateSensor(dt);
  }
  fx.shake *= Math.exp(-dt * 10);
  if (fx.shake < 0.3) fx.shake = 0;
  fx.punch *= Math.exp(-dt * 8);
  fx.glow = Math.max(0, fx.glow - dt * 2.2);
  requestAnimationFrame(frame);
  if (course) {
    guard('render', render);
    guard('rear', renderRear);
  }
  guard('hud', () => updateHUD(dt));
}

const reported = new Set();
function reportError(where, err) {
  const msg = `${where}: ${err && err.message ? err.message : err}`;
  if (reported.has(msg)) return;
  reported.add(msg);
  window.__errors = (window.__errors || []).concat(msg);
  try { toast(`Error (${msg}). Mandame captura de esto.`, 6000); } catch (e) { /* ignore */ }
}
function guard(where, fn) {
  try { fn(); } catch (err) {
    reportError(where, err);
    try { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; } catch (e) { /* ignore */ }
  }
}
window.addEventListener('error', e => reportError('js', e.error || e.message));
window.addEventListener('unhandledrejection', e => reportError('promise', e.reason));

function bindPedal(el, key) {
  let id = null;
  const set = e => {
    const r = el.getBoundingClientRect();
    input[key] = 0.25 + 0.75 * clamp((e.clientY - r.top) / r.height, 0, 1);
  };
  el.addEventListener('pointerdown', e => {
    e.preventDefault();
    audio();
    id = e.pointerId;
    try { el.setPointerCapture(id); } catch (err) { /* ignore */ }
    set(e);
    el.classList.add('on');
  });
  el.addEventListener('pointermove', e => { if (e.pointerId === id) set(e); });
  const up = e => {
    if (e.pointerId !== id) return;
    id = null;
    input[key] = 0;
    el.classList.remove('on');
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('lostpointercapture', up);
}
bindPedal($('#brake'), 'brakeP');
bindPedal($('#gas'), 'gasP');

(function bindWheel() {
  const el = $('#wheel');
  let id = null, ang = 0, lastTap = 0;
  const angleOf = e => {
    const r = el.getBoundingClientRect();
    return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
  };
  el.addEventListener('pointerdown', e => {
    if (id !== null) return;
    e.preventDefault();
    audio();
    id = e.pointerId;
    try { el.setPointerCapture(id); } catch (err) { /* ignore */ }
    ang = angleOf(e);
    const now = performance.now();
    input.centering = now - lastTap < 300;
    lastTap = now;
  });
  el.addEventListener('pointermove', e => {
    if (e.pointerId !== id) return;
    const a = angleOf(e);
    let d = a - ang;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    if (Math.abs(d) > 0.002) input.centering = false;
    car.wheel = clamp(car.wheel + d / DEG, -CAR.wheelMax, CAR.wheelMax);
    ang = a;
  });
  const up = e => { if (e.pointerId === id) id = null; };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('lostpointercapture', up);
})();

document.querySelectorAll('.gear').forEach(b => b.addEventListener('pointerdown', e => {
  e.preventDefault();
  audio();
  setGear(b.dataset.g);
}));

window.addEventListener('keydown', e => {
  if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;
  const code = e.code;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(code)) { e.preventDefault(); input.keys[code] = true; audio(); }
  const gears = { KeyP: 'P', KeyR: 'R', KeyN: 'N', KeyD: 'D' };
  if (gears[code] && !e.repeat) setGear(gears[code]);
  if (code === 'KeyC') input.centering = true;
  if (code === 'Escape') game.paused ? (game.running && closeModals()) : openModal('#menu');
});
window.addEventListener('keyup', e => { input.keys[e.code] = false; });
window.addEventListener('blur', () => { input.keys = {}; input.gasP = input.brakeP = 0; });
document.addEventListener('contextmenu', e => e.preventDefault());

document.querySelectorAll('[data-start]').forEach(b => b.addEventListener('click', () => {
  audio();
  const v = b.dataset.start;
  if (v === 'exam') startMode('exam', 0); else startMode('practice', Number(v));
}));
$('#btnMenu').addEventListener('click', () => openModal('#menu'));
$('#btnHelp').addEventListener('click', () => openModal('#help'));
$('#openHelp').addEventListener('click', () => openModal('#help'));
$('#btnRestart').addEventListener('click', () => {
  if (!game.mode) return;
  startMode(game.mode, game.mode === 'exam' ? 0 : game.stage);
});
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => {
  if (game.running) closeModals(); else openModal('#menu');
}));
$('#btnAgain').addEventListener('click', () => startMode(game.mode, game.mode === 'exam' ? 0 : game.stage));
$('#btnNext').addEventListener('click', () => startMode('practice', Math.min(STAGES.length - 1, game.stage + 1)));
$('#btnToMenu').addEventListener('click', () => openModal('#menu'));
$('#rpAgain').addEventListener('click', restartReplay);
$('#rpRetry').addEventListener('click', retryStage);
$('#rpGo').addEventListener('click', () => endReplay(true));
$('#objInfo').addEventListener('click', () => showGoal($('#objText').hidden));
document.querySelectorAll('.modal').forEach(m => m.addEventListener('click', e => {
  if (e.target === m && game.running && !game.done) closeModals();
}));

$('#zoomIn').addEventListener('pointerdown', e => { e.preventDefault(); cam.zoom = clamp(cam.zoom * 1.2, 0.5, 2.5); });
$('#zoomOut').addEventListener('pointerdown', e => { e.preventDefault(); cam.zoom = clamp(cam.zoom / 1.2, 0.5, 2.5); });
$('#viewToggle').addEventListener('pointerdown', e => {
  e.preventDefault();
  settings.view = settings.view === 'fixed' ? 'follow' : 'fixed';
  $('#setView').value = settings.view;
  saveJSON('vl208-settings', settings);
  toast(settings.view === 'fixed' ? 'Vista: calle fija' : 'Vista: detrás del auto');
});

(function bindSettings() {
  const rear = $('#setRear'), view = $('#setView'), aids = $('#setAids'), sound = $('#setSound');
  rear.value = settings.rear;
  view.value = settings.view;
  aids.checked = settings.aids;
  sound.checked = settings.sound;
  const save = () => saveJSON('vl208-settings', settings);
  rear.addEventListener('change', () => { settings.rear = rear.value; save(); });
  view.addEventListener('change', () => { settings.view = view.value; save(); });
  aids.addEventListener('change', () => { settings.aids = aids.checked; save(); });
  sound.addEventListener('change', () => { settings.sound = sound.checked; save(); });
})();

(function lockZoom() {
  const meta = document.querySelector('meta[name="viewport"]');
  const base = meta.getAttribute('content');
  const reset = () => {
    meta.setAttribute('content', base.replace('maximum-scale=1', 'maximum-scale=1.01'));
    requestAnimationFrame(() => meta.setAttribute('content', base));
  };
  let lastTouch = 0;
  document.addEventListener('touchend', e => {
    const inCard = e.target.closest && e.target.closest('.card');
    if (!inCard && e.timeStamp - lastTouch < 400) e.preventDefault();
    lastTouch = e.timeStamp;
  }, { passive: false });
  document.addEventListener('touchmove', e => {
    if (e.touches.length > 1 || !(e.target.closest && e.target.closest('.card'))) e.preventDefault();
  }, { passive: false });
  document.addEventListener('dblclick', e => e.preventDefault(), { passive: false });
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(t => document.addEventListener(t, e => e.preventDefault(), { passive: false }));
  const check = () => { if (window.visualViewport && visualViewport.scale > 1.01) reset(); };
  if (window.visualViewport) visualViewport.addEventListener('resize', check);
  document.addEventListener('touchend', () => setTimeout(check, 300));
  check();
})();

buildCourse();
placeCar(STAGES[0].start);
game.st = {};
STAGES[0].init(game.st);
snapCamera();
updateObjective();
openModal('#menu');
requestAnimationFrame(frame);
