// The readout that floats on any website once Mouse Mood is injected
// (by the browser extension or the bookmarklet). Shadow DOM keeps the host
// page's styles out and ours in. Everything stays on the page: no network.
import { create, FEATURES } from './index.ts';
import type { MoodHandle } from './index.ts';
import { COLOR, LABEL } from './types.ts';
import type { Reading } from './types.ts';
import MODEL from '../model/mood.min.json';

declare global { interface Window { __mouseMoodHud?: MoodHandle | null; __mouseMoodNoAuto?: boolean } }

const CLASS_NAMES: Record<string, string> = { none: 'Neutral', blocked: 'Blocked', lost: 'Lost', confused: 'Confused', waiting: 'Waiting', frustrated: 'Frustrated' };
const GREY = '#8a877e';

const CSS = `
:host { all: initial; }
.hud { position: fixed; right: 20px; bottom: 20px; width: 300px; z-index: 2147483647;
  background: #26251e; color: #eceae4; border-radius: 10px; padding: 16px 18px 14px;
  font: 400 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; letter-spacing: -0.01em;
  box-shadow: 0 12px 32px rgba(20, 19, 15, .28), 0 2px 6px rgba(20, 19, 15, .2); user-select: none;
  transition: transform .35s cubic-bezier(.2,.8,.2,1), opacity .25s; }
.hud.min .body { display: none; }
.top { display: flex; align-items: center; gap: 10px; cursor: grab; }
.top:active { cursor: grabbing; }
.dot { width: 10px; height: 10px; border-radius: 50%; background: #8a877e; flex: none; transition: background .2s; }
.mood { font-size: 22px; font-weight: 500; letter-spacing: -0.02em; flex: 1; }
.btn { all: unset; cursor: pointer; color: #b9b6ac; font-size: 13px; padding: 2px 6px; border-radius: 4px; }
.btn:hover { color: #fff; background: #3a3930; }
.btn:focus-visible { outline: 2px solid #7ea2ff; }
.meter { height: 4px; background: #3a3930; border-radius: 2px; margin: 12px 0 10px; overflow: hidden; }
.meter i { display: block; height: 100%; width: 0; background: #8a877e; transition: width .1s linear, background .2s; }
.why { color: #d6d3cb; min-height: 20px; }
.rows { margin-top: 10px; display: grid; gap: 3px; }
.row { display: grid; grid-template-columns: 78px 1fr 34px; gap: 8px; align-items: center; color: #b9b6ac; font-size: 13px; }
.row b { font-weight: 400; color: #eceae4; text-align: right; font-variant-numeric: tabular-nums; }
.bar { height: 3px; background: #3a3930; border-radius: 2px; overflow: hidden; }
.bar i { display: block; height: 100%; background: #b9b6ac; }
.foot { margin-top: 10px; color: #8a877e; font-size: 13px; }
@media (prefers-reduced-motion: reduce) { .hud, .meter i, .dot { transition: none; } }
`;

import { mountAura } from './aura.ts';

export function mountHud({ model = MODEL as Record<string, any> } = {}): MoodHandle {
  if (window.__mouseMoodHud) return window.__mouseMoodHud;
  const host = document.createElement('mouse-mood-hud');
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${CSS}</style>
    <div class="hud" role="status" aria-live="polite">
      <div class="top"><span class="dot"></span><span class="mood">Neutral</span>
        <button class="btn" data-a="min" aria-label="Collapse">–</button><button class="btn" data-a="close" aria-label="Turn Mouse Mood off">✕</button></div>
      <div class="body">
        <div class="meter"><i></i></div>
        <div class="why">Move, click and scroll as you normally would.</div>
        <div class="rows"></div>
        <div class="foot">Mouse Mood · reads timing and position only, nothing leaves this page</div>
      </div>
    </div>`;
  (document.body || document.documentElement).appendChild(host);
  const $ = (s: string) => root.querySelector(s) as HTMLElement;
  const rows = $('.rows');
  rows.innerHTML = Object.keys(CLASS_NAMES).map(k => `<div class="row" data-k="${k}"><span>${CLASS_NAMES[k]}</span><span class="bar"><i></i></span><b>0%</b></div>`).join('');

  const aura = mountAura(root);
  const draw = (r: Reading) => {
    aura.set(r);
    const m = r.alert ? r.mood : (r.mood === 'away' ? 'away' : null);
    $('.mood').textContent = m ? LABEL[m] : 'Neutral';
    $('.dot').style.background = m ? COLOR[m] : GREY;
    const bar = $('.meter i'); bar.style.width = (r.score * 100).toFixed(0) + '%'; bar.style.background = r.mood ? COLOR[r.mood] : GREY;
    $('.why').textContent = r.alert && r.reason ? r.reason[0].toUpperCase() + r.reason.slice(1) : m === 'away' ? 'Pointer left the page or nothing moved for a while.' : 'Reading looks calm.';
    if (r.probs) for (const [k, v] of Object.entries(r.probs)) {
      const el = rows.querySelector(`[data-k="${k}"]`); if (!el) continue;
      const pct = (v * 100).toFixed(0) + '%'; (el.querySelector('i') as HTMLElement).style.width = pct; (el.querySelector('b') as HTMLElement).textContent = pct;
    }
  };
  const mood = create({ model, onChange: draw });

  // drag by the top row (pointer capture, respects the grab offset)
  const hud = $('.hud'), top = $('.top');
  top.addEventListener('pointerdown', (e: PointerEvent) => {
    if ((e.target as Element).closest('.btn')) return;
    top.setPointerCapture(e.pointerId);
    const r = hud.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top;
    const move = (ev: PointerEvent) => { hud.style.left = Math.max(4, Math.min(innerWidth - r.width - 4, ev.clientX - ox)) + 'px'; hud.style.top = Math.max(4, Math.min(innerHeight - 40, ev.clientY - oy)) + 'px'; hud.style.right = 'auto'; hud.style.bottom = 'auto'; };
    const up = () => { top.removeEventListener('pointermove', move); top.removeEventListener('pointerup', up); };
    top.addEventListener('pointermove', move); top.addEventListener('pointerup', up);
  });
  root.addEventListener('click', e => {
    const a = ((e.target as Element).closest('[data-a]') as HTMLElement | null)?.dataset.a;
    if (a === 'min') hud.classList.toggle('min');
    if (a === 'close') { mood.stop(); aura.stop(); host.remove(); window.__mouseMoodHud = null; }
  });
  window.__mouseMoodHud = mood;
  return mood;
}

export { FEATURES };
if (!window.__mouseMoodNoAuto) {
  if (document.body) mountHud(); else document.addEventListener('DOMContentLoaded', () => mountHud(), { once: true });
}
