// Public API.
//   const mood = MouseMood.create({ model, onChange: r => ..., baselineKey: 'mm-baseline' })
//   mood.signal('blocked' | 'error' | 'progress' | 'nav' | 'busy' | 'idle')
//   mood.onEvent = e => ...   // raw normalized events, used by record mode
//   mood.stop()
import { loadModel, predict } from './runtime.ts';
import { MoodCore } from './mood.ts';
import { attachSensor } from './sensor.ts';
import { FEATURES } from './features.ts';
export { attachSensor };

export { FEATURES, loadModel, predict, MoodCore };

import type { Model, Reading, AppSignal, MoodEvent } from './types.ts';
export { LABEL, COLOR } from './types.ts';
export type { Model, Reading, MoodEvent } from './types.ts';

export interface CreateOptions { model: Model | Record<string, any> | string; onChange?: (r: Reading) => void; baselineKey?: string | null; tickMs?: number }
export interface MoodHandle { core: MoodCore; onEvent: ((e: MoodEvent) => void) | null; last: Reading | null; signal(s: AppSignal): void; stop(): void }

export function create({ model, onChange, baselineKey = 'mm-baseline', tickMs = 66 }: CreateOptions): MoodHandle {
  const m = typeof model === 'object' && model.format === 'mm-gbdt-1' && (model as Model).trees[0]?.f instanceof Int32Array ? model as Model : loadModel(model);
  let baseline;
  try { if (baselineKey) baseline = JSON.parse(localStorage.getItem(baselineKey) || 'null') || undefined; } catch { }
  const core = new MoodCore(m, { baseline });
  const api: MoodHandle = { core, onEvent: null, last: null, signal: s => sensor.signal(s), stop: () => { clearInterval(iv); clearInterval(save); sensor.stop(); } };
  const sensor = attachSensor(e => { core.push(e); if (api.onEvent) api.onEvent(e); });
  const iv = setInterval(() => {
    const r = core.tick(performance.now());
    api.last = r;
    if (onChange) onChange(r);
  }, tickMs);
  const save = setInterval(() => { try { if (baselineKey) localStorage.setItem(baselineKey, JSON.stringify(core.eng.base)); } catch { } }, 10000);
  return api;
}
