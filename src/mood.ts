// MoodCore: feature engine + fast rules + trees + smoother. DOM-free.
import { FeatureEngine, FEATURES } from './features.ts';
import { predict } from './runtime.ts';
import { fastRules } from './rules.ts';
import type { RuleHit } from './rules.ts';
import { UI_MOOD } from './types.ts';
import type { Model, ModelClass, Mood, MoodEvent, Reading, UiMood } from './types.ts';
import type { Baseline } from './features.ts';
const START = 0.30;     // reading where the reaction starts

export class MoodCore {
  model: Model; eng: FeatureEngine; learn: boolean;
  score = 0; label: UiMood | null = null; reason = ''; cls: ModelClass | 'rule' = 'none';
  lastHigh = -Infinity; lastT: number | null = null; lastModelT = -Infinity;
  probs: Float64Array | null = null; feats: Float64Array | null = null;
  ruleT = -Infinity; ruleHit: RuleHit | null = null; streak = 0; streakCls: string | null = null; newReading = false;
  alertUntil = -1; alertMood: UiMood | null = null; alertReason = '';

  constructor(model: Model, { baseline, learn = true }: { baseline?: Partial<Baseline>; learn?: boolean } = {}) {
    this.model = model;
    // a model trained on a subset of features: point its splits at the full vector
    if (model.features && model.features.join() !== FEATURES.join() && !model._remapped) {
      const ix = model.features.map(n => FEATURES.indexOf(n));
      if (ix.includes(-1)) throw new Error('model uses a feature this engine does not compute: ' + model.features[ix.indexOf(-1)]);
      for (const tr of model.trees) for (let i = 0; i < tr.f.length; i++) tr.f[i] = ix[tr.f[i]];
      model._remapped = true;
    }
    this.eng = new FeatureEngine(baseline);
    this.learn = learn;
  }

  push(e: MoodEvent): void { this.eng.push(e); }

  reasonFor(cls: ModelClass, f: Float64Array): string {
    const g = (n: string) => f[FEATURES.indexOf(n)];
    switch (cls) {
      case 'blocked': return g('app_blocked') ? 'the step is blocked' : `${g('disabled30')} presses on a disabled control, no progress for ${Math.round(g('since_progress'))}s`;
      case 'lost': return `${g('nav60')} sections opened, ${Math.round(g('since_progress'))}s since progress`;
      case 'confused': return g('circ8') > 1 ? 'circling around one spot' : `hovering controls without pressing (${g('hover_ctrl').toFixed(1)}s)`;
      case 'waiting': return `no response for ${Math.round(g('since_press'))}s after a press`;
      case 'frustrated': return g('resubmit60') ? 'sent the same entry again after it failed' : g('burst') >= 3 ? 'repeated presses on one spot' : 'fighting the interface';
      default: return '';
    }
  }

  // Call every ~66 ms. The trees run every 250 ms.
  tick(now: number): Reading {
    const dt = this.lastT === null ? 0.066 : Math.min(1, (now - this.lastT) / 1000);
    this.lastT = now;
    this.eng.prune(now);   // also while away, so a tab left open for hours does not keep growing
    const st = this.eng.state(now);

    // Away: a plain rule, not the model; the screen stays as it is.
    const keysRecent = this.eng.keys.length && now - this.eng.keys[this.eng.keys.length - 1].t < 30000;
    const wheelRecent = this.eng.wheels.length && now - this.eng.wheels[this.eng.wheels.length - 1].t < 30000;
    if (st.hidden || st.out || (st.still > 45 && !keysRecent && !wheelRecent)) {
      return this.out('away', now);
    }

    if (now - this.lastModelT >= 250) {
      this.lastModelT = now;
      this.feats = this.eng.compute(now);
      this.probs = predict(this.model, this.feats);
      this.newReading = true;
    }
    const rule = fastRules(this.eng, now);
    if (rule) { this.ruleHit = rule; this.ruleT = now; }

    // model reading: strongest non-neutral class against its own alert line
    let target = 0, cls: ModelClass | 'rule' = 'none';
    if (this.probs) {
      const probs = this.probs;
      this.model.classes.forEach((c, i) => {
        if (c === 'none') return;
        const thr = this.model.thresholds?.[c] ?? 0.65;
        const p = probs[i];
        const s = p <= START ? 0 : Math.min(1, (p - START) / Math.max(0.01, thr - START));
        if (s > target) { target = s; cls = c; }
      });
    }
    let label: UiMood | null = UI_MOOD[cls as ModelClass], reason = cls !== 'none' && this.feats ? this.reasonFor(cls as ModelClass, this.feats) : '';
    if (this.ruleHit && now - this.ruleT < 1500 && this.ruleHit.strength >= target) {
      target = this.ruleHit.strength; label = this.ruleHit.mood; reason = this.ruleHit.reason; cls = 'rule';
    }

    // alert: current evidence at the alert line (model at its threshold, or a strong rule), latched 1.5 s
    // the trees must agree on two readings in a row (0.5 s) before an alert: one blip never alerts
    if (this.newReading) { this.newReading = false; this.streak = cls !== 'rule' && target >= 0.999 ? (this.streakCls === cls ? this.streak + 1 : 1) : 0; this.streakCls = cls; }
    if ((cls !== 'rule' && target >= 0.999 && this.streak >= 2) || (cls === 'rule' && target >= 0.8)) { this.alertUntil = now + 1500; this.alertMood = label; this.alertReason = reason; }

    // smoother: rise in ~0.1 s, hold 1 s, then ease back (slowly while the pointer rests: they may be reading)
    if (target >= this.score) {
      this.score += (target - this.score) * (1 - Math.exp(-dt / 0.1));
      if (target > 0.05) { this.lastHigh = now; this.label = label; this.reason = reason; this.cls = cls; }
    } else if (now - this.lastHigh > 1000) {
      const tau = st.still > 2 ? 30 : 3;
      this.score = Math.max(target, this.score * Math.exp(-dt / tau));
    }
    if (this.score < 0.02) { this.score = 0; this.label = null; this.reason = ''; this.cls = 'none'; }

    if (this.learn && this.feats && this.score === 0 && !rule) this.eng.learnBaseline(this.feats);
    return this.out(this.label, now);
  }

  out(mood: Mood | null, now: number): Reading {
    const alert = mood !== 'away' && now < this.alertUntil, probs = this.probs;
    return {
      t: now, mood: mood === 'away' ? 'away' : alert ? this.alertMood : (this.score > 0 ? this.label : null),
      score: this.score, alert, reason: alert ? this.alertReason : this.reason, source: this.cls,
      probs: probs ? Object.fromEntries(this.model.classes.map((c, i) => [c, probs[i]])) : null,
      features: this.feats,
    };
  }
}
