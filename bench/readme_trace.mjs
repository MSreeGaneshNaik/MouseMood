// Draws a real bench session as a "seismograph" SVG for the README: pointer speed, the planted
// episodes (ground truth from the bot) and what Mouse Mood said, second by second.
//   node bench/readme_trace.mjs [runfile] > assets/readme/session.svg
import fs from 'node:fs';
import { loadModel } from '../src/runtime.ts';
import { MoodCore } from '../src/mood.ts';
const model = loadModel(fs.readFileSync('model/mood.min.json', 'utf8'));
const UI = { blocked: 'frustrated', lost: 'lost', confused: 'confused', waiting: 'waiting', frustrated: 'frustrated' };
const COL = { frustrated: '#c2361f', confused: '#b7791f', lost: '#6b4fbb', waiting: '#2456d6' };
function replay(r) {
  const core = new MoodCore(model), ev = r.events, out = []; let j = 0, lx = null, ly = null, lt = null, sp = 0;
  for (let t = ev[0].t + 1000; t <= ev[ev.length - 1].t; t += 250) {
    let d = 0;
    while (j < ev.length && ev[j].t <= t) { const e = ev[j++]; core.push(e); if (e.type === 'move') { if (lx !== null) d += Math.hypot(e.x - lx, e.y - ly); lx = e.x; ly = e.y; } }
    sp += (d * 4 - sp) * 0.5;
    const o = core.tick(t); out.push({ t, sp, mood: o.alert ? o.mood : null });
  }
  return out;
}
let file = process.argv[2];
if (!file) {                                       // pick a session where both episodes were caught fast
  let best = null;
  for (const f of fs.readdirSync('bench/runs').filter(f => f.endsWith('.json')).sort()) {
    const r = JSON.parse(fs.readFileSync('bench/runs/' + f)); if (r.error || !r.segs.length || r.events.length < 500) continue;
    const o = replay(r); let score = 0;
    for (const s of r.segs) { const hit = o.find(p => p.t >= s.t0 && p.t <= s.t0 + 10000 && p.mood === UI[s.cls]); if (hit) score += 10 - (hit.t - s.t0) / 1000; }
    const fa = o.filter(p => p.mood && !r.segs.some(s => p.t >= s.t0 - 1000 && p.t <= s.t1 + 8000)).length;
    score -= fa; const kinds = new Set(r.segs.map(s => UI[s.cls])).size;
    if (kinds === 2 && (!best || score > best[0])) best = [score, f];
  }
  file = best[1];
}
const r = JSON.parse(fs.readFileSync(file.includes('/') ? file : 'bench/runs/' + file)), o = replay(r);
const W = 1200, H = 360, L = 40, R = 40, t0 = o[0].t, t1 = o[o.length - 1].t, X = t => L + (t - t0) / (t1 - t0) * (W - L - R);
const maxSp = Math.max(...o.map(p => p.sp)) || 1, base = 210, amp = 120, Y = v => base - Math.sqrt(v / maxSp) * amp;
const host = new URL(r.site).host;
let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="system-ui,-apple-system,Segoe UI,sans-serif">
<rect width="${W}" height="${H}" fill="#26251e"/>`;
for (let s = 0; s <= (t1 - t0) / 1000; s += 10) svg += `<line x1="${X(t0 + s * 1000).toFixed(1)}" y1="60" x2="${X(t0 + s * 1000).toFixed(1)}" y2="${base + 30}" stroke="#3a3930" stroke-width="1"/><text x="${X(t0 + s * 1000).toFixed(1)}" y="${base + 48}" fill="#8a877e" font-size="11" text-anchor="middle">${s}s</text>`;
for (const s of r.segs) { const c = COL[UI[s.cls]]; svg += `<rect x="${X(s.t0).toFixed(1)}" y="60" width="${(X(s.t1) - X(s.t0)).toFixed(1)}" height="${base - 30}" fill="${c}" opacity=".16"/><text x="${(X(s.t0) + 6).toFixed(1)}" y="78" fill="${c}" font-size="12" font-weight="600">bot acts ${s.cls}</text>`; }
const pts = o.map(p => `${X(p.t).toFixed(1)},${Y(p.sp).toFixed(1)}`).join(' ');
svg += `<polyline points="${pts}" fill="none" stroke="#eceae4" stroke-width="1.4" stroke-linejoin="round" opacity=".9"></polyline>`;
// what the model said: a lane of coloured ticks
let k = 0;
while (k < o.length) { if (!o[k].mood) { k++; continue; } let e = k; while (e + 1 < o.length && o[e + 1].mood === o[k].mood) e++; svg += `<rect x="${X(o[k].t).toFixed(1)}" y="${base + 62}" width="${Math.max(2, X(o[e].t) - X(o[k].t)).toFixed(1)}" height="22" rx="2" fill="${COL[o[k].mood] || '#8a877e'}"/>`; k = e + 1; }
svg += `<rect x="${L}" y="${base + 62}" width="${W - L - R}" height="22" fill="none" stroke="#3a3930"/>`;
svg += `<text x="${L}" y="34" fill="#eceae4" font-size="18" font-weight="600">One real session, ${host}, bot "${r.agent}"</text>`;
svg += `<text x="${W - R}" y="34" fill="#8a877e" font-size="12" text-anchor="end">white line: pointer speed · shaded: what the bot was acting · bottom lane: what Mouse Mood said</text>`;
svg += `<text x="${L}" y="${base + 106}" fill="#8a877e" font-size="12">Mouse Mood alerts</text></svg>`;
process.stdout.write(svg); console.error('used', file);
