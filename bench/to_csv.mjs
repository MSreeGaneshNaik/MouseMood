// Turn saved live-site agent sessions into training rows (same features and labels as the simulator).
//   node bench/to_csv.mjs out.csv siteIndex,siteIndex,...
const RUNS = process.env.RUNS || 'bench/runs';
import fs from 'node:fs';
import { featurize } from '../sim/simulate.js';
import { FEATURES } from '../src/features.ts';
const out = process.argv[2], sites = process.argv[3].split(',').map(Number);
let buf = ['session', 't', 'y', 'aware', ...FEATURES].join(',') + '\n';
for (const f of fs.readdirSync(RUNS).filter(f => f.endsWith('.json'))) {
  const r = JSON.parse(fs.readFileSync(RUNS + '/' + f, 'utf8'));
  if (r.error || r.events.length < 200 || !r.segs.length || !sites.includes(r.si)) continue;
  const sid = 900000 + r.si * 10 + r.ai;
  featurize({ ev: r.events, segs: r.segs }, 250, (t, y, v) => { buf += `${sid},${t.toFixed(0)},${y},0,${Array.from(v, x => +x.toFixed(4)).join(',')}\n`; });
}
fs.writeFileSync(out, buf);
