// Feature engine: turns a stream of normalized input events into a fixed vector
// of measures. Pure JS, no DOM, so the browser and the Node simulator share it
// byte for byte (that is what keeps training and runtime in sync).
//
// Normalized events (all times in ms):
//   {type:'move',  t, x, y, c, n}      c = pointer is over a clickable element (0/1), n = over navigation (0/1)
//   {type:'press', t, x, y, k, near}   k = 'ok' | 'disabled' | 'nothing' ; near = a clickable within 30px
//   {type:'wheel', t, dy}
//   {type:'key',   t, k}               k = 'char' | 'del' | 'enter' | 'find' (Ctrl/Cmd+F)
//   {type:'invalid', t}                a field became invalid
//   {type:'resubmit', t}               same field sent again unchanged after it failed
//   {type:'app',   t, s, u}            s = 'progress' | 'nav' | 'blocked' | 'error' | 'busy' | 'idle'; u = page id on nav
//   {type:'leave'|'enter'|'hidden'|'visible', t}

import type { MoodEvent, EventOf } from './types.ts';

export const FEATURES: readonly string[] = [
  // movement, last 8 s
  'spd_mean', 'spd_p90', 'active_ratio', 'path_eff', 'rev_rate', 'shake_max',
  'turn_rate', 'circ3', 'circ8', 'submove_rate', 'hover_ctrl', 'idle_now', 'bbox8',
  // presses
  'press8', 'burst', 'nothing8', 'disabled8', 'disabled30', 'nearmiss8',
  'press30', 'press60', 'since_press',
  // scrolling
  'wheel8', 'scroll_rev15', 'scroll_abs15', 'scroll_eff15',
  // typing and forms
  'keys8', 'del_ratio15', 'invalid30', 'resubmit60',
  // context (time since progress, sections opened, app facts)
  'since_progress', 'nav15', 'nav60', 'step_time', 'app_blocked', 'app_errors60', 'app_busy',
  'cells30', 'revisits30', 'press_since_progress',
  // longer lookbacks
  'spd_mean30', 'rev_rate30', 'press_trend',
  // relative to this person's usual pace
  'spd_rel', 'rev_rel', 'press_rel', 'active_rel',
  // v2: looking for something (lost) needs a longer view
  'nav_hover15', 'nav_hover60', 'pages60', 'page_revisits60', 'scroll_rev60', 'scroll_abs60',
  'find60', 'cells60', 'revisits60', 'press60_ok',
];
export const NF = FEATURES.length;

export const DEFAULT_BASELINE = { speed: 180, rev: 0.8, pressRate: 0.25, active: 0.35 };
export type Baseline = typeof DEFAULT_BASELINE;
export interface MoveStats { spd: number; p90: number; active: number; eff: number; rev: number; shake: number; turn: number; sub: number; hover: number; bbox: number; xs: Float64Array; ys: Float64Array; sp: Float64Array; n: number }
type Timed = { t: number };

const BIN = 50;          // ms, movement is resampled to 20 Hz so sampling rate doesn't matter
const KEEP = 61000;      // ms of history kept
const MOVE_ON = 30;      // px/s that counts as moving
const CELL = 100;        // px grid for "returning to the same places"

export class FeatureEngine {
  base: Baseline;
  moves: EventOf<'move'>[] = []; presses: EventOf<'press'>[] = []; wheels: EventOf<'wheel'>[] = []; keys: EventOf<'key'>[] = [];
  invalids: Timed[] = []; resubmits: Timed[] = []; app: EventOf<'app'>[] = [];
  lastProgress: number | null = null; lastNav: number | null = null; blockedSince: number | null = null;
  busy = false; start: number | null = null; out = false; hidden = false; nCalm = 0;
  last: { m30: MoveStats; p30: number } | null = null;

  constructor(baseline?: Partial<Baseline>) {
    this.base = { ...DEFAULT_BASELINE, ...(baseline || {}) };
  }

  push(e: MoodEvent): void {
    if (this.start === null) this.start = e.t;
    switch (e.type) {
      case 'move': this.moves.push(e); this.out = false; break;
      case 'press': this.presses.push(e); break;
      case 'wheel': this.wheels.push(e); break;
      case 'key': this.keys.push(e); break;
      case 'invalid': this.invalids.push(e); break;
      case 'resubmit': this.resubmits.push(e); break;
      case 'leave': this.out = true; break;
      case 'enter': this.out = false; break;
      case 'hidden': this.hidden = true; break;
      case 'visible': this.hidden = false; break;
      case 'app':
        this.app.push(e);
        if (e.s === 'progress') { this.lastProgress = e.t; this.blockedSince = null; this.busy = false; }
        else if (e.s === 'nav') this.lastNav = e.t;
        else if (e.s === 'blocked') this.blockedSince = e.t;
        else if (e.s === 'busy') this.busy = true;
        else if (e.s === 'idle') this.busy = false;
        break;
    }
  }

  prune(now: number): void {
    const cut = now - KEEP;
    for (const a of [this.moves, this.presses, this.wheels, this.keys, this.invalids, this.resubmits, this.app] as Timed[][]) {
      let i = 0;
      while (i < a.length && a[i].t < cut) i++;
      if (i) a.splice(0, i);
    }
  }

  // Resample movement to 50 ms bins between [from, now].
  bins(now: number, ms: number) {
    const n = Math.round(ms / BIN), xs = new Float64Array(n), ys = new Float64Array(n), cs = new Uint8Array(n);
    const m = this.moves, from = now - ms;
    let j = 0; while (j < m.length && m[j].t < from) j++;
    let px = j > 0 ? m[j - 1].x : (m.length ? m[0].x : 0), py = j > 0 ? m[j - 1].y : (m.length ? m[0].y : 0), pc = j > 0 ? m[j - 1].c : 0;
    for (let b = 0; b < n; b++) {
      const end = from + (b + 1) * BIN;
      while (j < m.length && m[j].t <= end) { px = m[j].x; py = m[j].y; pc = m[j].c; j++; }
      xs[b] = px; ys[b] = py; cs[b] = pc;
    }
    return { xs, ys, cs, n };
  }

  moveStats(now: number, ms: number): MoveStats {
    const { xs, ys, cs, n } = this.bins(now, ms);
    const sp = new Float64Array(n);
    let path = 0, active = 0, turn = 0, revs = 0, hover = 0;
    let ax = 0, ay = 0, dirx = 0, diry = 0, lastHead: number | null = null, hx = 0, hy = 0;
    let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
    const revT: number[] = [];
    for (let b = 1; b < n; b++) {
      const dx = xs[b] - xs[b - 1], dy = ys[b] - ys[b - 1], d = Math.hypot(dx, dy);
      sp[b] = d / (BIN / 1000); path += d;
      if (sp[b] > MOVE_ON) active++;
      if (cs[b]) hover += BIN / 1000;
      minx = Math.min(minx, xs[b]); maxx = Math.max(maxx, xs[b]); miny = Math.min(miny, ys[b]); maxy = Math.max(maxy, ys[b]);
      // reversals, robust to sampling: accumulate until 6 px of travel
      ax += dx; ay += dy;
      if (Math.abs(ax) > 6) { const s = Math.sign(ax); if (dirx && s !== dirx) { revs++; revT.push(b); } dirx = s; ax = 0; }
      if (Math.abs(ay) > 6) { const s = Math.sign(ay); if (diry && s !== diry) { revs++; revT.push(b); } diry = s; ay = 0; }
      // turning, on 4 px segments
      hx += dx; hy += dy;
      if (Math.hypot(hx, hy) > 4) {
        const h = Math.atan2(hy, hx);
        if (lastHead !== null) { let a = h - lastHead; while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; turn += Math.abs(a); }
        lastHead = h; hx = 0; hy = 0;
      }
    }
    // submovements: local speed minima between moving bins
    let sub = 0;
    for (let b = 2; b < n - 1; b++) if (sp[b] < sp[b - 1] && sp[b] <= sp[b + 1] && sp[b - 1] > 120 && sp[b + 1] > 120) sub++;
    // shake: max reversals inside any 1 s while fast
    let shake = 0;
    if (revT.length) {
      let i = 0;
      for (let k = 0; k < revT.length; k++) {
        while (revT[k] - revT[i] >= 20) i++;
        const cnt = k - i + 1;
        if (cnt > shake) {
          let s = 0; for (let b = Math.max(1, revT[k] - 20); b <= revT[k]; b++) s += sp[b];
          if (s / 20 > 350) shake = cnt;
        }
      }
    }
    const sorted = Array.from(sp).sort((a, b) => a - b);
    const secs = ms / 1000;
    const net = Math.hypot(xs[n - 1] - xs[0], ys[n - 1] - ys[0]);
    return {
      spd: path / secs, p90: sorted[Math.floor(n * 0.9)] || 0, active: active / (n - 1),
      eff: path > 20 ? net / path : 1, rev: revs / secs, shake, turn: turn / secs, sub: sub / secs,
      hover, bbox: isFinite(minx) ? Math.hypot(maxx - minx, maxy - miny) : 0, xs, ys, sp, n,
    };
  }

  // Signed loops around one spot in the last `ms` (circling), only if it stays local.
  circling(now: number, ms: number): number {
    const { xs, ys, n } = this.bins(now, ms);
    let sum = 0, last: number | null = null, hx = 0, hy = 0, minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
    for (let b = 1; b < n; b++) {
      hx += xs[b] - xs[b - 1]; hy += ys[b] - ys[b - 1];
      minx = Math.min(minx, xs[b]); maxx = Math.max(maxx, xs[b]); miny = Math.min(miny, ys[b]); maxy = Math.max(maxy, ys[b]);
      if (Math.hypot(hx, hy) > 4) {
        const h = Math.atan2(hy, hx);
        if (last !== null) { let a = h - last; while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; sum += a; }
        last = h; hx = 0; hy = 0;
      }
    }
    const span = Math.max(maxx - minx, maxy - miny);
    return span < 320 && span > 12 ? Math.abs(sum) / (2 * Math.PI) : 0;
  }

  compute(now: number): Float64Array {
    this.prune(now);
    const f = new Float64Array(NF);
    const since = (a: Timed[], ms: number) => { let c = 0; for (let i = a.length - 1; i >= 0 && a[i].t >= now - ms; i--) c++; return c; };
    const m8 = this.moveStats(now, 8000), m30 = this.moveStats(now, 30000);
    let i = 0;
    f[i++] = m8.spd; f[i++] = m8.p90; f[i++] = m8.active; f[i++] = m8.eff; f[i++] = m8.rev; f[i++] = m8.shake;
    f[i++] = m8.turn; f[i++] = this.circling(now, 3000); f[i++] = this.circling(now, 8000); f[i++] = m8.sub; f[i++] = m8.hover;
    // idle_now: seconds since the pointer last moved
    let idle = 0; for (let b = m8.n - 1; b > 0 && m8.sp[b] <= MOVE_ON; b--) idle += BIN / 1000;
    if (idle >= 7.9) { const lm = this.moves.length ? this.moves[this.moves.length - 1].t : (this.start ?? now); idle = Math.min(60, (now - lm) / 1000); }
    f[i++] = idle; f[i++] = m8.bbox;
    // presses
    const P = this.presses, p8 = P.filter(p => p.t >= now - 8000);
    let burst = 0;
    for (let a = 0; a < p8.length; a++) {
      let c = 1; for (let b = a + 1; b < p8.length && p8[b].t - p8[a].t <= 1000; b++) if (Math.hypot(p8[b].x - p8[a].x, p8[b].y - p8[a].y) < 50) c++;
      burst = Math.max(burst, c);
    }
    f[i++] = p8.length; f[i++] = burst;
    f[i++] = p8.filter(p => p.k === 'nothing').length;
    f[i++] = p8.filter(p => p.k === 'disabled').length;
    f[i++] = P.filter(p => p.t >= now - 30000 && p.k === 'disabled').length;
    f[i++] = p8.filter(p => p.k === 'nothing' && p.near).length;
    f[i++] = since(P, 30000); f[i++] = since(P, 60000);
    f[i++] = P.length ? Math.min(60, (now - P[P.length - 1].t) / 1000) : 60;
    // scrolling
    const W8 = this.wheels.filter(w => w.t >= now - 8000), W15 = this.wheels.filter(w => w.t >= now - 15000);
    let abs8 = 0; for (const w of W8) abs8 += Math.abs(w.dy);
    let abs15 = 0, net15 = 0, srev = 0, sd = 0;
    for (const w of W15) { abs15 += Math.abs(w.dy); net15 += w.dy; const s = Math.sign(w.dy); if (sd && s && s !== sd) srev++; if (s) sd = s; }
    f[i++] = abs8 / 1000; f[i++] = srev; f[i++] = abs15 / 1000; f[i++] = abs15 > 0 ? Math.abs(net15) / abs15 : 1;
    // typing
    const K15 = this.keys.filter(k => k.t >= now - 15000);
    f[i++] = since(this.keys, 8000);
    f[i++] = K15.length ? K15.filter(k => k.k === 'del').length / K15.length : 0;
    f[i++] = since(this.invalids, 30000); f[i++] = since(this.resubmits, 60000);
    // context
    const ref = this.lastProgress ?? this.start ?? now;
    f[i++] = Math.min(120, (now - ref) / 1000);
    const navs = this.app.filter(a => a.s === 'nav');
    f[i++] = navs.filter(a => a.t >= now - 15000).length; f[i++] = navs.filter(a => a.t >= now - 60000).length;
    f[i++] = Math.min(120, (now - Math.max(ref, this.lastNav ?? -Infinity)) / 1000);
    f[i++] = this.blockedSince !== null ? 1 : 0;
    f[i++] = this.app.filter(a => a.s === 'error' && a.t >= now - 60000).length;
    f[i++] = this.busy ? 1 : 0;
    // returning to the same places (100 px cells, last 30 s)
    const seen = new Map(); let cur = -1, rev = 0;
    for (let b = 0; b < m30.n; b++) {
      const c = Math.floor(m30.xs[b] / CELL) * 1000 + Math.floor(m30.ys[b] / CELL);
      if (c !== cur) { if (seen.has(c)) rev++; seen.set(c, 1); cur = c; }
    }
    f[i++] = seen.size; f[i++] = rev;
    f[i++] = Math.min(50, P.filter(p => p.t >= ref).length);
    // lookbacks
    f[i++] = m30.spd; f[i++] = m30.rev;
    f[i++] = p8.length / 8 - since(P, 60000) / 60;
    // relative to the person's usual pace
    const b = this.base;
    f[i++] = m8.spd / b.speed; f[i++] = m8.rev / b.rev; f[i++] = (since(P, 30000) / 30) / b.pressRate; f[i++] = m8.active / b.active;
    // v2 lost signals
    let nh15 = 0, nh60 = 0, lt: number | null = null, ln = 0;
    for (const m of this.moves) { if (lt !== null && ln) { const d = Math.min(500, m.t - lt); if (m.t >= now - 15000) nh15 += d; if (m.t >= now - 60000) nh60 += d; } lt = m.t; ln = m.n || 0; }
    f[i++] = nh15 / 1000; f[i++] = nh60 / 1000;
    const navs60 = navs.filter(a => a.t >= now - 60000), seenU = new Set<number>(); let prev = 0;
    for (const a of navs60) { const u = a.u ?? null; if (u !== null) { if (seenU.has(u)) prev++; seenU.add(u); } }
    f[i++] = seenU.size; f[i++] = prev;
    let s60abs = 0, s60rev = 0, sd60 = 0;
    for (const w of this.wheels) { if (w.t < now - 60000) continue; s60abs += Math.abs(w.dy); const sg = Math.sign(w.dy); if (sd60 && sg && sg !== sd60) s60rev++; if (sg) sd60 = sg; }
    f[i++] = s60rev; f[i++] = s60abs / 1000;
    f[i++] = this.keys.filter(k => k.k === 'find' && k.t >= now - 60000).length;
    const m60 = this.bins(now, 60000), seen60 = new Map(); let cur60 = -1, rev60 = 0;
    for (let q = 0; q < m60.n; q += 2) { const c = Math.floor(m60.xs[q] / CELL) * 1000 + Math.floor(m60.ys[q] / CELL); if (c !== cur60) { if (seen60.has(c)) rev60++; seen60.set(c, 1); cur60 = c; } }
    f[i++] = seen60.size; f[i++] = rev60;
    f[i++] = P.filter(p => p.t >= now - 60000 && p.k === 'ok').length;
    this.last = { m30, p30: since(P, 30000) };
    return f;
  }

  // Slowly learn the person's usual pace. Call only when things are calm.
  learnBaseline(f: Float64Array): void {
    const b = this.base, ix = (n: string) => f[FEATURES.indexOf(n)];
    if (ix('active_ratio') < 0.05) return;           // resting pointer says nothing about pace
    // fast warm-up (running mean over the first ~10 s of calm use), then a slow ~5 min memory
    this.nCalm++;
    const rate = 1 / Math.min(1200, 8 + this.nCalm);
    b.speed += (Math.max(40, ix('spd_mean')) - b.speed) * rate;
    b.rev += (Math.max(0.1, ix('rev_rate')) - b.rev) * rate;
    b.pressRate += (Math.max(0.03, ix('press30') / 30) - b.pressRate) * rate;
    b.active += (Math.max(0.05, ix('active_ratio')) - b.active) * rate;
  }

  state(now: number) {
    const lm = this.moves.length ? this.moves[this.moves.length - 1].t : this.start ?? now;
    return { out: this.out, hidden: this.hidden, still: (now - lm) / 1000 };
  }
}
