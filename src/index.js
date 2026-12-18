// Public API.
//   const mood = MouseMood.create({ model, onChange: r => ..., baselineKey: 'mm-baseline' })
//   mood.signal('blocked' | 'error' | 'progress' | 'nav' | 'busy' | 'idle')
//   mood.onEvent = e => ...   // raw normalized events, used by record mode
//   mood.stop()
import { loadModel, predict } from './runtime.js';
import { MoodCore } from './mood.js';
import { attachSensor } from './sensor.js';
import { FEATURES } from './features.js';
export { attachSensor };

export { FEATURES, loadModel, predict, MoodCore };

export function create({ model, onChange, baselineKey = 'mm-baseline', tickMs = 66 } = {}) {
  const m = model.trees && model.trees[0] && model.trees[0].f instanceof Int32Array ? model : loadModel(model);
  let baseline;
  try { if (baselineKey) baseline = JSON.parse(localStorage.getItem(baselineKey) || 'null') || undefined; } catch { }
  const core = new MoodCore(m, { baseline });
  const api = { core, onEvent: null, last: null };
  const sensor = attachSensor(e => { core.push(e); if (api.onEvent) api.onEvent(e); });
  const iv = setInterval(() => {
    const r = core.tick(performance.now());
    api.last = r;
    if (onChange) onChange(r);
  }, tickMs);
  const save = setInterval(() => { try { if (baselineKey) localStorage.setItem(baselineKey, JSON.stringify(core.eng.base)); } catch { } }, 10000);
  api.signal = s => sensor.signal(s);
  api.stop = () => { clearInterval(iv); clearInterval(save); sensor.stop(); };
  return api;
}
