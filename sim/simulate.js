// Session simulator: synthetic desktop people on a synthetic page, with planted
// episodes (frustrated, blocked, confused, lost, waiting) between stretches of
// ordinary use. Every event has an exact label, so training data is free.
//
//   node sim/simulate.js <sessions> <seed0> <out.csv>
import { FeatureEngine, FEATURES } from '../src/features.js';
import fs from 'node:fs';

export const CLASSES = ['none', 'blocked', 'lost', 'confused', 'waiting', 'frustrated'];

function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

const VW = 1440, VH = 900;

function makePage(R) {
  const nav = [], btn = [], fields = [];
  for (let i = 0; i < 8; i++) nav.push({ x: 20, y: 100 + i * 56, w: 180, h: 40, kind: 'nav' });
  for (let i = 0; i < 10; i++) btn.push({ x: 280 + R() * 1000, y: 120 + R() * 680, w: 90 + R() * 80, h: 36, kind: 'btn', primary: i < 3 });
  for (let i = 0; i < 3; i++) fields.push({ x: 300 + R() * 600, y: 150 + i * 120 + R() * 40, w: 280, h: 36, kind: 'field' });
  const pay = { x: 1100, y: 780, w: 160, h: 44, kind: 'btn', primary: true, locked: true };
  return { nav, btn, fields, pay, all: [...nav, ...btn, ...fields, pay] };
}

function hit(page, x, y, lockedActive) {
  let over = null, near = false;
  for (const r of page.all) {
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) over = r;
    else if (x >= r.x - 30 && x <= r.x + r.w + 30 && y >= r.y - 30 && y <= r.y + r.h + 30) near = true;
  }
  if (!over) return { k: 'nothing', c: 0, near };
  if (over.locked && lockedActive) return { k: 'disabled', c: 1, near, r: over };
  return { k: 'ok', c: 1, near, r: over };
}

const center = (r, R, j = 0.3) => [r.x + r.w * (0.5 + (R() - 0.5) * j), r.y + r.h * (0.5 + (R() - 0.5) * j)];

class Sim {
  constructor(seed) {
    const R = this.R = rng(seed);
    this.p = {                                     // persona
      speed: 0.35 + R() * 1.9, tremor: 0.2 + R() * 2.8, hz: [60, 75, 125, 144][Math.floor(R() * 4)],
      pause: 0.5 + R() * 1.5, curve: (R() - 0.5) * 0.25, overshoot: 0.1 + R() * 0.4,
      typeGap: 110 + R() * 200, fidget: R() * 0.5, appAware: R() < 0.6,
    };
    this.page = makePage(R);
    this.t = 0; this.x = 700; this.y = 450; this.ev = []; this.segs = [];
    this.locked = true; this.spinP = 0.5;
  }
  emit(e) { this.ev.push(e); }
  app(s, force, extra) { if (force || this.p.appAware) this.emit({ type: 'app', t: this.t, s, ...extra }); }
  navTo(nv) { this.moveTo(...center(nv, this.R)); this.press(); this.app('nav', true, { u: this.page.nav.indexOf(nv) + 1 }); }
  autoBusy(on) { if (!this.p.appAware && this.R() < this.spinP) this.app(on ? 'busy' : 'idle', true); }
  wait(ms) { this.t += ms; }

  moveTo(tx, ty, { speed = 1, curve = null, noOvershoot = false } = {}) {
    const R = this.R, p = this.p;
    tx = Math.max(2, Math.min(VW - 2, tx)); ty = Math.max(2, Math.min(VH - 2, ty));
    const D = Math.hypot(tx - this.x, ty - this.y);
    if (D < 1) return;
    let ox = tx, oy = ty;
    const over = !noOvershoot && D > 150 && R() < p.overshoot;
    if (over) { const k = 1.04 + R() * 0.08; ox = this.x + (tx - this.x) * k; oy = this.y + (ty - this.y) * k; }
    const dur = (0.12 + 0.11 * Math.log2(D / 30 + 1)) * 1000 / (p.speed * speed) * (0.85 + R() * 0.3);
    const dt = 1000 / p.hz, sx = this.x, sy = this.y, cv = curve ?? (p.curve + (R() - 0.5) * 0.15);
    const nx = -(oy - sy) / D, ny = (ox - sx) / D;
    for (let u = dt; u <= dur; u += dt * (0.9 + R() * 0.2)) {
      const tau = u / dur, s = 10 * tau ** 3 - 15 * tau ** 4 + 6 * tau ** 5, arc = Math.sin(Math.PI * s) * cv * D;
      const x = sx + (ox - sx) * s + nx * arc + (R() - 0.5) * p.tremor * 2, y = sy + (oy - sy) * s + ny * arc + (R() - 0.5) * p.tremor * 2;
      this.mv(this.t + u, x, y);
    }
    this.t += dur; this.x = ox; this.y = oy; this.mv(this.t, ox, oy);
    if (over) { this.wait(60 + R() * 120); this.moveTo(tx, ty, { noOvershoot: true, speed: 0.8 }); }
  }
  mv(t, x, y) { x = Math.max(0, Math.min(VW, x)); y = Math.max(0, Math.min(VH, y)); this.emit({ type: 'move', t, x, y, c: hit(this.page, x, y, this.locked).c, n: x <= 220 && y >= 90 && y <= 560 ? 1 : 0 }); }

  press() {
    const h = hit(this.page, this.x, this.y, this.locked);
    this.emit({ type: 'press', t: this.t, x: this.x, y: this.y, k: h.k, near: h.near });
    this.wait(60 + this.R() * 90);
    return h;
  }
  fidget(ms) {                                     // tiny idle drift while reading or thinking
    const R = this.R, end = this.t + ms;
    while (this.t < end) {
      if (R() < 0.35) { this.moveTo(this.x + (R() - 0.5) * 60, this.y + (R() - 0.5) * 40, { speed: 0.4 }); }
      this.wait(400 + R() * 1600);
    }
  }
  type(n, delP = 0.08) {
    for (let i = 0; i < n; i++) {
      const k = this.R() < delP ? 'del' : 'char';
      this.emit({ type: 'key', t: this.t, k }); this.wait(this.p.typeGap * (0.5 + this.R()));
    }
  }
  scroll(n, dir = 1, backP = 0.1) {
    for (let i = 0; i < n; i++) {
      const d = this.R() < backP ? -dir : dir;
      this.emit({ type: 'wheel', t: this.t, dy: d * (60 + this.R() * 120) }); this.wait(80 + this.R() * 700 * this.p.pause);
    }
  }
  pick(a) { return a[Math.floor(this.R() * a.length)]; }

  // ---------- calm behaviours (label: none) ----------
  task() {
    const b = this.pick(this.page.btn); this.moveTo(...center(b, this.R)); this.wait(120 + this.R() * 400 * this.p.pause);
    this.press(); if (b.primary || this.R() < 0.3) this.app('progress', !this.p.appAware && b.primary);
    this.wait(300 + this.R() * 1500 * this.p.pause);
  }
  form() {
    const f = this.pick(this.page.fields); this.moveTo(...center(f, this.R)); this.wait(150 + this.R() * 300); this.press();
    this.type(4 + Math.floor(this.R() * 20));
    if (this.R() < 0.5) { this.emit({ type: 'key', t: this.t, k: 'enter' }); this.app('progress', !this.p.appAware); }
    this.wait(300 + this.R() * 800);
  }
  read() {
    this.moveTo(400 + this.R() * 800, 300 + this.R() * 400, { speed: 0.7 });
    this.scroll(3 + Math.floor(this.R() * 10), 1, 0.08); this.fidget(1500 + this.R() * 8000);
  }
  explore() {                                      // easy flow, several sections, but it works out
    for (let i = 0, n = 1 + Math.floor(this.R() * 3); i < n; i++) {
      this.navTo(this.pick(this.page.nav)); this.wait(600 + this.R() * 2500);
    }
    this.task();
  }
  fast() { for (let i = 0; i < 3 + this.R() * 5; i++) { this.moveTo(this.R() * VW, this.R() * VH, { speed: 1.6 }); this.wait(80 + this.R() * 300); } this.task(); }
  calm(ms) {
    const end = this.t + ms;
    while (this.t < end) {
      const r = this.R();
      if (r < 0.32) this.task(); else if (r < 0.5) this.form(); else if (r < 0.7) this.read();
      else if (r < 0.82) this.explore(); else if (r < 0.9) this.fast();
      else if (r < 0.95) { if (this.R() < 0.08) this.emit({ type: 'key', t: this.t, k: 'find' }); this.fidget(2000 + this.R() * 10000); }
      else { this.moveTo(this.R() * VW, this.R() * VH); this.wait(2000 + this.R() * 4000); }   // just pondering, then carry on
    }
  }

  // ---------- planted episodes ----------
  frustrated(ms) {
    const end = this.t + ms;
    while (this.t < end) {
      const r = this.R();
      if (r < 0.3) {                               // rage presses on one spot
        const tgt = this.R() < 0.5 ? this.pick(this.page.btn) : this.page.pay;
        this.moveTo(...center(tgt, this.R));
        for (let i = 0, n = 3 + Math.floor(this.R() * 5); i < n; i++) { this.press(); this.wait(60 + this.R() * 200); }
      } else if (r < 0.55) {                       // shake
        const amp = 30 + this.R() * 120, hz = 3.5 + this.R() * 4, dur = 500 + this.R() * 1500, cx = this.x, cy = this.y, dt = 1000 / this.p.hz;
        for (let u = 0; u < dur; u += dt) this.mv(this.t + u, cx + amp * Math.sin(2 * Math.PI * hz * u / 1000), cy + (this.R() - 0.5) * amp * 0.4);
        this.t += dur;
      } else if (r < 0.75) {                       // same entry sent again after it failed
        const f = this.pick(this.page.fields); this.moveTo(...center(f, this.R)); this.press(); this.type(3 + Math.floor(this.R() * 6), 0.3);
        this.emit({ type: 'key', t: this.t, k: 'enter' }); this.emit({ type: 'invalid', t: this.t }); this.app('error', this.R() < 0.5);
        this.wait(400 + this.R() * 800); this.emit({ type: 'key', t: this.t, k: 'enter' }); this.emit({ type: 'resubmit', t: this.t }); this.emit({ type: 'invalid', t: this.t });
        
      } else if (r < 0.88) {                       // presses on nothing, near a control
        const b = this.pick(this.page.btn); this.moveTo(b.x - 15, b.y + b.h + 12);
        for (let i = 0; i < 2 + this.R() * 3; i++) { this.press(); this.wait(100 + this.R() * 300); }
      } else { this.moveTo(this.R() * VW, this.R() * VH, { speed: 1.8 }); }
      this.wait(200 + this.R() * 900);
    }
  }
  blocked(ms) {                                    // locked Pay: presses it, checks the form, comes back
    const end = this.t + ms; this.app('blocked');
    while (this.t < end) {
      this.moveTo(...center(this.page.pay, this.R)); this.wait(200 + this.R() * 600);
      for (let i = 0, n = 1 + Math.floor(this.R() * 2); i < n; i++) { this.press(); this.wait(300 + this.R() * 900); }
      if (!this.p.appAware && this.R() < 0.3) { /* fallback sensor can't tell */ }
      const r = this.R();
      if (r < 0.4) { const f = this.pick(this.page.fields); this.moveTo(...center(f, this.R)); this.wait(500 + this.R() * 1500); }
      else if (r < 0.7) { this.scroll(2 + Math.floor(this.R() * 4), this.R() < 0.5 ? 1 : -1, 0.3); }
      else this.fidget(1000 + this.R() * 3000);
    }
  }
  confused(ms) {
    const end = this.t + ms;
    while (this.t < end) {
      const r = this.R(), b = this.pick([...this.page.btn, ...this.page.fields]);
      const [cx, cy] = center(b, this.R);
      if (r < 0.4) {                               // circling one spot
        this.moveTo(cx + 40, cy, { speed: 0.6 });
        const rad = 18 + this.R() * 50, loops = 1.2 + this.R() * 2, per = 700 + this.R() * 900, dt = 1000 / this.p.hz, dir = this.R() < 0.5 ? 1 : -1;
        for (let u = 0; u < loops * per; u += dt) { const a = dir * 2 * Math.PI * u / per; this.mv(this.t + u, cx + rad * Math.cos(a) + (this.R() - 0.5) * 4, cy + rad * 0.8 * Math.sin(a)); }
        this.t += loops * per; this.x = cx + rad; this.y = cy;
      } else if (r < 0.75) {                       // hovering round a control without pressing
        for (let i = 0; i < 3 + this.R() * 4; i++) { this.moveTo(cx + (this.R() - 0.5) * b.w, cy + (this.R() - 0.5) * 50, { speed: 0.5 }); this.wait(200 + this.R() * 700); }
      } else {                                     // slow down and turn back
        const sx = this.x, sy = this.y; this.moveTo(sx + (cx - sx) * 0.6, sy + (cy - sy) * 0.6, { speed: 0.5 }); this.wait(300 + this.R() * 800);
        this.moveTo(sx + (this.R() - 0.5) * 80, sy + (this.R() - 0.5) * 80, { speed: 0.6 });
      }
      this.wait(200 + this.R() * 900);
    }
  }
  lost(ms) {
    const end = this.t + ms, few = [this.pick(this.page.btn), this.pick(this.page.btn), this.pick(this.page.nav)];
    const sections = [this.pick(this.page.nav), this.pick(this.page.nav), this.pick(this.page.nav)];
    while (this.t < end) {
      const r = this.R();
      if (r < 0.3) { this.navTo(this.pick(this.R() < 0.6 ? sections : this.page.nav)); this.wait(500 + this.R() * 1500); this.scroll(2 + Math.floor(this.R() * 4), 1, 0.2); }
      else if (r < 0.45) {                         // hover along the menu without choosing
        for (let i = 0, n = 2 + Math.floor(this.R() * 4); i < n; i++) { this.moveTo(...center(this.pick(this.page.nav), this.R, 0.8), { speed: 0.6 }); this.wait(300 + this.R() * 900); }
      }
      else if (r < 0.65) { this.scroll(4 + Math.floor(this.R() * 6), this.R() < 0.5 ? 1 : -1, 0.45); }
      else if (r < 0.72) { this.emit({ type: 'key', t: this.t, k: 'find' }); this.wait(800 + this.R() * 1500); this.type(3 + Math.floor(this.R() * 6), 0.15); }
      else { const p = this.pick(few); this.moveTo(...center(p, this.R, 0.8)); this.wait(400 + this.R() * 1000); }
      this.wait(200 + this.R() * 600);
    }
  }
  waiting(ms) {                                    // silent slow save
    const b = this.pick(this.page.btn.filter(x => x.primary)); this.moveTo(...center(b, this.R)); this.press();
    if (!this.p.appAware) this.emit({ type: 'app', t: this.t + 1500, s: 'progress' });
    this.app('busy'); this.autoBusy(true);
    const end = this.t + ms;
    while (this.t < end) { this.fidget(1500 + this.R() * 3000); if (this.R() < 0.25) { this.moveTo(...center(b, this.R)); this.press(); } }
    this.app('idle'); this.autoBusy(false); this.app('progress', !this.p.appAware);
  }

  run(totalMs) {
    this.calm(5000 + this.R() * 20000);
    while (this.t < totalMs) {
      const cls = this.pick(['blocked', 'lost', 'confused', 'waiting', 'frustrated']);
      const dur = { blocked: [12, 40], lost: [15, 45], confused: [8, 25], waiting: [6, 20], frustrated: [6, 22] }[cls];
      const ms = (dur[0] + this.R() * (dur[1] - dur[0])) * 1000;
      const t0 = this.t;
      if (cls === 'blocked') { this.locked = true; this.blocked(ms); this.locked = false; this.app('progress'); }
      else this[cls](ms);
      this.segs.push({ cls, t0, t1: this.t });
      this.calm(10000 + this.R() * 50000);
    }
    this.ev.sort((a, b) => a.t - b.t);
    return this;
  }
}

export function generateSession(seed, totalMs = 240000) {
  const s = new Sim(seed);
  s.locked = false;
  return s.run(totalMs);
}

// Label at time t: the episode's class once it has run 1.5 s; skip the 8 s after it ends (the 8 s window still holds it) (the window still holds it).
export function labelAt(segs, t) {
  for (const s of segs) {
    if (t >= s.t0 && t < s.t1) return t - s.t0 < 1500 ? -1 : CLASSES.indexOf(s.cls);
    if (t >= s.t1 && t < s.t1 + 8000) return -1;
  }
  return 0;
}

export function featurize(sess, step = 250, onRow) {
  const eng = new FeatureEngine();
  let j = 0; const ev = sess.ev, end = ev[ev.length - 1].t;
  for (let t = ev[0].t + 3000; t <= end; t += step) {
    while (j < ev.length && ev[j].t <= t) eng.push(ev[j++]);
    const f = eng.compute(t), y = labelAt(sess.segs, t);
    if (y === 0) eng.learnBaseline(f);
    onRow(t, y, f);
  }
}

if (process.argv[1] && process.argv[1].endsWith('simulate.js')) {
  const n = +process.argv[2] || 50, seed0 = +process.argv[3] || 1, out = process.argv[4] || 'data.csv';
  const fd = fs.openSync(out, 'w');
  fs.writeSync(fd, ['session', 't', 'y', 'aware', ...FEATURES].join(',') + '\n');
  for (let k = 0; k < n; k++) {
    const sess = generateSession(seed0 + k);
    let buf = '';
    featurize(sess, 250, (t, y, f) => { buf += `${seed0 + k},${t.toFixed(0)},${y},${+sess.p.appAware},${Array.from(f, v => +v.toFixed(4)).join(',')}\n`; });
    fs.writeSync(fd, buf);
    if (k % 20 === 0) console.error(`session ${k}/${n}`);
  }
  fs.closeSync(fd);
}
