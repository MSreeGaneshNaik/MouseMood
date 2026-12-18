// Fast tier: the obvious cases, read from the last 1-2 seconds, every 66 ms.
// Each rule returns a mood and a plain-words reason so developers know what to fix.

import type { FeatureEngine } from './features.ts';
import type { UiMood } from './types.ts';

export interface RuleHit { mood: UiMood; strength: number; reason: string }

export function fastRules(eng: FeatureEngine, now: number): RuleHit | null {
  const P = eng.presses;
  const recent: typeof P = [];
  for (let i = P.length - 1; i >= 0 && P[i].t >= now - 1500; i--) recent.push(P[i]);

  // a press on a disabled control
  const dis = recent.filter(p => p.k === 'disabled' && p.t >= now - 600);
  if (dis.length) return { mood: 'frustrated', strength: dis.length >= 2 ? 1 : 0.8, reason: `pressed a disabled control${dis.length > 1 ? ` ${dis.length}x` : ''}` };

  // three quick presses on one spot, or on nothing
  for (let a = 0; a < recent.length; a++) {
    let same = 1;
    for (let b = 0; b < recent.length; b++) if (b !== a && Math.abs(recent[b].t - recent[a].t) <= 1000 && Math.hypot(recent[b].x - recent[a].x, recent[b].y - recent[a].y) < 40) same++;
    if (same >= 3) return { mood: 'frustrated', strength: Math.min(1, same / 4), reason: `${same} quick presses on one spot` };
  }
  const nothing = recent.filter(p => p.k === 'nothing' && p.t >= now - 1000);
  if (nothing.length >= 3) return { mood: 'frustrated', strength: 1, reason: `${nothing.length} presses on nothing` };

  // the pointer shaken back and forth at speed
  const s = eng.moveStats(now, 1500);
  if (s.shake >= 5) return { mood: 'frustrated', strength: Math.min(1, s.shake / 7), reason: 'pointer shaken back and forth' };

  // circling one spot
  const loops = eng.circling(now, 2500);
  if (loops >= 1.6 && s.spd > 80) return { mood: 'confused', strength: Math.min(1, loops / 2.5), reason: 'circling one spot' };

  return null;
}
