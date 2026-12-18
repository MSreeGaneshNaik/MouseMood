// Cursor aura: a small ring that follows the pointer on a spring and takes the shape of the
// current mood. Our own visual language: calm = thin ring, frustrated = tight ring with a
// tremor and short sparks, confused = dashed ring with orbiting dots, lost = wide slow ring with
// a drifting compass tick, waiting = a progress arc, away = fades out.
// One canvas, pointer-events none, sleeps when nothing changes.

import { COLOR as HEX, LABEL } from './types.ts';
import type { Mood, Reading } from './types.ts';

type AuraMood = Mood | 'none';
const rgb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const COLOR = Object.fromEntries(Object.entries(HEX).map(([k, v]) => [k, rgb(v)])) as Record<AuraMood, number[]>;
const RADIUS: Record<AuraMood, number> = { none: 13, frustrated: 10, confused: 18, lost: 30, waiting: 16, away: 13 };
const HIT = 'a[href],button,input,select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=checkbox],[tabindex]';

export interface Aura { set(r: Reading): void; stop(): void }

export function mountAura(root: ShadowRoot | HTMLElement, { guides = true } = {}): Aura {
  const cv = document.createElement('canvas');
  cv.setAttribute('aria-hidden', 'true');
  cv.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483646';
  root.appendChild(cv);
  const ctx = cv.getContext('2d')!;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let dpr = 1, W = 0, H = 0;
  const size = () => { dpr = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * dpr; };
  size(); addEventListener('resize', size);

  // spring state (critically damped, response ~0.12 s): position, radius, colour, visibility
  const s: { x: number; y: number; vx: number; vy: number; tx: number; ty: number; r: number; rv: number; c: number[]; a: number; ta: number; mood: AuraMood; k: number; tk: number; spin: number; seen: boolean; g: number; tg: number; spd: number; box: { x: number; y: number; w: number; h: number } | null; score: number } = { x: -99, y: -99, vx: 0, vy: 0, tx: -99, ty: -99, r: 13, rv: 0, c: [...COLOR.none], a: 0, ta: 0, mood: 'none', k: 0, tk: 0, spin: 0, seen: false, g: 0, tg: 0, spd: 0, box: null, score: 0 };
  let lastT = 0, lastX = 0, lastY = 0, boxAt = 0;
  let raf = 0, last = 0, lastMove = 0;

  const onMove = (e: PointerEvent) => {
    const t = performance.now();
    if (lastT) { const dt = Math.max(1, t - lastT), v = Math.hypot(e.clientX - lastX, e.clientY - lastY) / dt * 1000; s.spd += (v - s.spd) * Math.min(1, dt / 120); }
    lastT = t; lastX = e.clientX; lastY = e.clientY;
    s.tx = e.clientX; s.ty = e.clientY; lastMove = t; s.tg = guides ? 1 : 0;
    if (guides && t - boxAt > 80) { boxAt = t; const el = document.elementFromPoint(e.clientX, e.clientY), h = el?.closest(HIT); const r = h && h.getBoundingClientRect(); s.box = r && r.width < W * 0.9 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; }
    if (!s.seen) { s.x = s.tx; s.y = s.ty; s.seen = true; }
    if (s.mood !== 'away') s.ta = 1;
    wake();
  };
  addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('mouseleave', () => { s.ta = 0; wake(); });

  function spring(x: number, v: number, target: number, w: number, dt: number): [number, number] {           // exact critically damped step (stable at any dt)
    const c1 = x - target, c2 = v + w * c1, e = Math.exp(-w * dt);
    return [target + (c1 + c2 * dt) * e, (c2 - w * (c1 + c2 * dt)) * e];
  }

  function frame(now: number) {
    const dt = Math.min(0.05, (now - (last || now)) / 1000) || 0.016; last = now;
    const rm = reduce.matches, w = 2 * Math.PI / 0.12;
    if (rm) { s.x = s.tx; s.y = s.ty; s.vx = s.vy = 0; }
    else { [s.x, s.vx] = spring(s.x, s.vx, s.tx, w, dt); [s.y, s.vy] = spring(s.y, s.vy, s.ty, w, dt); }
    const tr = RADIUS[s.mood] * (1 + 0.25 * s.k);
    [s.r, s.rv] = spring(s.r, s.rv, tr, 2 * Math.PI / 0.3, dt);
    const tc = COLOR[s.mood] || COLOR.none;
    for (let i = 0; i < 3; i++) s.c[i] += (tc[i] - s.c[i]) * Math.min(1, dt * 8);
    s.a += (s.ta - s.a) * Math.min(1, dt * 6);
    if (now - lastMove > 1600) s.tg = 0;
    s.g += (s.tg - s.g) * Math.min(1, dt * (s.tg ? 10 : 3));
    s.k += (s.tk - s.k) * Math.min(1, dt * 5);
    s.spin += dt * (s.mood === 'confused' ? 1.6 : s.mood === 'waiting' ? 4 : s.mood === 'lost' ? 0.5 : 0);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    if (s.a > 0.01 && s.seen) { if (s.g > 0.01) drawGuides(); draw(now / 1000, rm); }

    const settled = Math.abs(s.x - s.tx) < 0.2 && Math.abs(s.y - s.ty) < 0.2 && Math.abs(s.r - tr) < 0.1 && Math.abs(s.a - s.ta) < 0.01 && Math.abs(s.k - s.tk) < 0.01 && Math.abs(s.g - s.tg) < 0.01 && !(s.tg === 0 && s.g > 0.01) && s.tg === 0;
    const animated = !rm && s.a > 0.01 && s.mood !== 'none' && s.mood !== 'away';
    raf = settled && !animated ? 0 : requestAnimationFrame(frame);
  }
  function wake() { if (!raf) { last = 0; raf = requestAnimationFrame(frame); } }

  // pixel guides: crosshair hairlines with ruler ticks, an outline of the control under the
  // pointer with its size, and a small live readout of position, speed and mood
  function drawGuides() {
    const [r, g, b] = s.c.map(Math.round), al = s.g * s.a, col = (v: number) => `rgba(${r},${g},${b},${v * al})`;
    const x = Math.round(s.x) + 0.5, y = Math.round(s.y) + 0.5;
    ctx.lineWidth = 1; ctx.lineCap = 'butt';
    ctx.strokeStyle = col(0.16); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    ctx.strokeStyle = col(0.5); ctx.beginPath();          // ruler ticks every 10 px near the pointer, longer every 50
    for (let d = -120; d <= 120; d += 10) {
      if (!d) continue; const L = (Math.round(s.x + d) % 50 === 0) ? 6 : 3, fade = 1 - Math.abs(d) / 130;
      ctx.moveTo(x + d, y - L * fade); ctx.lineTo(x + d, y + L * fade); ctx.moveTo(x - L * fade, y + d); ctx.lineTo(x + L * fade, y + d);
    }
    ctx.stroke();
    ctx.font = '500 10.5px system-ui, -apple-system, sans-serif'; ctx.textBaseline = 'middle';
    const tag = (txt: string, tx: number, ty: number, fill: string) => { const w = ctx.measureText(txt).width + 10; ctx.fillStyle = fill; ctx.fillRect(Math.round(tx), Math.round(ty - 8), Math.round(w), 16); ctx.fillStyle = `rgba(255,255,255,${0.95 * al})`; ctx.fillText(txt, Math.round(tx + 5), Math.round(ty)); return w; };
    if (s.box) {                                         // outline the control and give its size
      const bx = Math.round(s.box.x) + 0.5, by = Math.round(s.box.y) + 0.5, bw = Math.round(s.box.w), bh = Math.round(s.box.h);
      ctx.strokeStyle = col(0.85); ctx.setLineDash([3, 3]); ctx.strokeRect(bx, by, bw, bh); ctx.setLineDash([]);
      ctx.fillStyle = col(0.9); for (const [cx, cy] of [[bx, by], [bx + bw, by], [bx, by + bh], [bx + bw, by + bh]]) ctx.fillRect(cx - 2, cy - 2, 4, 4);
      tag(`${bw} × ${bh}`, bx, by - 12 < 8 ? by + bh + 12 : by - 12, col(0.85));
    }
    const lines = [`x ${Math.round(s.x)}  y ${Math.round(s.y)}`, `${Math.round(s.spd)} px/s`, `${LABEL[s.mood] || 'Neutral'} ${Math.round(s.score * 100)}%`];
    let lx = x + 22, ly = y + 30; if (lx + 120 > W) lx = x - 140; if (ly + 56 > H) ly = y - 66;
    lines.forEach((t, i) => tag(t, lx, ly + i * 18, i === 2 ? col(0.92) : `rgba(38,37,30,${0.78 * al})`));
  }

  function draw(t: number, rm: boolean) {
    const [r, g, b] = s.c.map(Math.round), col = (al: number) => `rgba(${r},${g},${b},${al * s.a})`;
    let x = s.x, y = s.y, R = s.r;
    ctx.lineCap = 'round';
    if (s.mood === 'frustrated' && !rm) { x += Math.sin(t * 47) * 1.6 * s.k; y += Math.cos(t * 53) * 1.6 * s.k; }

    // soft fill that grows with how sure the model is
    ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fillStyle = col(0.06 + 0.12 * s.k); ctx.fill();

    if (s.mood === 'confused') {
      ctx.setLineDash([4, 5]); ctx.lineDashOffset = -s.spin * 12;
      ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.strokeStyle = col(0.85); ctx.lineWidth = 1.6; ctx.stroke(); ctx.setLineDash([]);
      for (let i = 0; i < 3; i++) { const a = s.spin * (1 + i * 0.35) + i * 2.1; ctx.beginPath(); ctx.arc(x + Math.cos(a) * (R + 5), y + Math.sin(a) * (R + 5), 2, 0, Math.PI * 2); ctx.fillStyle = col(0.9); ctx.fill(); }
    } else if (s.mood === 'waiting') {
      ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.strokeStyle = col(0.2); ctx.lineWidth = 2; ctx.stroke();
      const a0 = s.spin, len = 1.1 + Math.sin(t * 2.2) * 0.6;
      ctx.beginPath(); ctx.arc(x, y, R, a0, a0 + len); ctx.strokeStyle = col(0.95); ctx.lineWidth = 2.4; ctx.stroke();
    } else if (s.mood === 'lost') {
      ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.strokeStyle = col(0.55); ctx.lineWidth = 1.2; ctx.stroke();
      const a = s.spin + Math.sin(t * 0.9) * 0.8;      // compass tick that drifts, never settles
      ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * (R - 6), y + Math.sin(a) * (R - 6)); ctx.lineTo(x + Math.cos(a) * (R + 6), y + Math.sin(a) * (R + 6)); ctx.strokeStyle = col(0.95); ctx.lineWidth = 2.2; ctx.stroke();
    } else if (s.mood === 'frustrated') {
      ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.strokeStyle = col(0.95); ctx.lineWidth = 2.2; ctx.stroke();
      if (!rm) for (let i = 0; i < 6; i++) {            // short sparks that flick outward
        const ph = (t * 2.4 + i / 6) % 1, a = i * Math.PI / 3 + 0.3, r0 = R + 3 + ph * 8;
        ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0); ctx.lineTo(x + Math.cos(a) * (r0 + 4), y + Math.sin(a) * (r0 + 4)); ctx.strokeStyle = col((1 - ph) * 0.9); ctx.lineWidth = 1.6; ctx.stroke();
      }
    } else {
      ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.strokeStyle = col(0.45); ctx.lineWidth = 1.2; ctx.stroke();
    }
  }

  return {
    set(r: Reading) {                                // r = MoodCore output
      const m: AuraMood = r.mood === 'away' ? 'away' : r.alert && r.mood ? r.mood : 'none';
      if (m !== s.mood) { s.mood = m; s.rv += m === 'none' ? 0 : 60; }  // a small kick when the mood changes
      s.score = m === 'none' ? (r.probs?.none ?? 0) : (r.score || 0);
      s.tk = m === 'none' || m === 'away' ? 0 : Math.max(0.3, Math.min(1, r.score || 0));
      s.ta = m === 'away' ? 0 : (performance.now() - lastMove < 60000 ? 1 : s.ta);
      wake();
    },
    stop() { cancelAnimationFrame(raf); removeEventListener('pointermove', onMove); cv.remove(); },
  };
}
