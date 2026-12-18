// Cursor aura: a small ring that follows the pointer on a spring and takes the shape of the
// current mood. Our own visual language: calm = thin ring, frustrated = tight ring with a
// tremor and short sparks, confused = dashed ring with orbiting dots, lost = wide slow ring with
// a drifting compass tick, waiting = a progress arc, away = fades out.
// One canvas, pointer-events none, sleeps when nothing changes.

const COLOR = { none: [38, 37, 30], frustrated: [194, 54, 31], confused: [183, 121, 31], lost: [107, 79, 187], waiting: [36, 86, 214], away: [138, 135, 126] };
const RADIUS = { none: 13, frustrated: 10, confused: 18, lost: 30, waiting: 16, away: 13 };

export function mountAura(root) {
  const cv = document.createElement('canvas');
  cv.setAttribute('aria-hidden', 'true');
  cv.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483646';
  root.appendChild(cv);
  const ctx = cv.getContext('2d');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let dpr = 1, W = 0, H = 0;
  const size = () => { dpr = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * dpr; };
  size(); addEventListener('resize', size);

  // spring state (critically damped, response ~0.12 s): position, radius, colour, visibility
  const s = { x: -99, y: -99, vx: 0, vy: 0, tx: -99, ty: -99, r: 13, rv: 0, c: [...COLOR.none], a: 0, ta: 0, mood: 'none', k: 0, tk: 0, spin: 0, seen: false };
  let raf = 0, last = 0, lastMove = 0;

  const onMove = e => {
    s.tx = e.clientX; s.ty = e.clientY; lastMove = performance.now();
    if (!s.seen) { s.x = s.tx; s.y = s.ty; s.seen = true; }
    if (s.mood !== 'away') s.ta = 1;
    wake();
  };
  addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('mouseleave', () => { s.ta = 0; wake(); });

  function spring(x, v, target, w, dt) {           // exact critically damped step (stable at any dt)
    const c1 = x - target, c2 = v + w * c1, e = Math.exp(-w * dt);
    return [target + (c1 + c2 * dt) * e, (c2 - w * (c1 + c2 * dt)) * e];
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - (last || now)) / 1000) || 0.016; last = now;
    const rm = reduce.matches, w = 2 * Math.PI / 0.12;
    if (rm) { s.x = s.tx; s.y = s.ty; s.vx = s.vy = 0; }
    else { [s.x, s.vx] = spring(s.x, s.vx, s.tx, w, dt); [s.y, s.vy] = spring(s.y, s.vy, s.ty, w, dt); }
    const tr = RADIUS[s.mood] * (1 + 0.25 * s.k);
    [s.r, s.rv] = spring(s.r, s.rv, tr, 2 * Math.PI / 0.3, dt);
    const tc = COLOR[s.mood] || COLOR.none;
    for (let i = 0; i < 3; i++) s.c[i] += (tc[i] - s.c[i]) * Math.min(1, dt * 8);
    s.a += (s.ta - s.a) * Math.min(1, dt * 6);
    s.k += (s.tk - s.k) * Math.min(1, dt * 5);
    s.spin += dt * (s.mood === 'confused' ? 1.6 : s.mood === 'waiting' ? 4 : s.mood === 'lost' ? 0.5 : 0);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    if (s.a > 0.01 && s.seen) draw(now / 1000, rm);

    const settled = Math.abs(s.x - s.tx) < 0.2 && Math.abs(s.y - s.ty) < 0.2 && Math.abs(s.r - tr) < 0.1 && Math.abs(s.a - s.ta) < 0.01 && Math.abs(s.k - s.tk) < 0.01;
    const animated = !rm && s.a > 0.01 && s.mood !== 'none' && s.mood !== 'away';
    raf = settled && !animated ? 0 : requestAnimationFrame(frame);
  }
  function wake() { if (!raf) { last = 0; raf = requestAnimationFrame(frame); } }

  function draw(t, rm) {
    const [r, g, b] = s.c.map(Math.round), col = al => `rgba(${r},${g},${b},${al * s.a})`;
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
    set(r) {                                         // r = MoodCore output
      const m = r.mood === 'away' ? 'away' : r.alert ? (r.mood === 'blocked' ? 'frustrated' : r.mood) : 'none';
      if (m !== s.mood) { s.mood = m; s.rv += m === 'none' ? 0 : 60; }  // a small kick when the mood changes
      s.tk = m === 'none' || m === 'away' ? 0 : Math.max(0.3, Math.min(1, r.score || 0));
      s.ta = m === 'away' ? 0 : (performance.now() - lastMove < 60000 ? 1 : s.ta);
      wake();
    },
    stop() { cancelAnimationFrame(raf); removeEventListener('pointermove', onMove); cv.remove(); },
  };
}
