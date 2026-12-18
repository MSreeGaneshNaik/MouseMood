// MoodCore: feature engine + fast rules + trees + smoother. DOM-free.
import { FeatureEngine, FEATURES } from './features.js';
import { predict } from './runtime.js';
import { fastRules } from './rules.js';

const UI_MOOD = { none: null, blocked: 'frustrated', lost: 'lost', confused: 'confused', waiting: 'waiting', frustrated: 'frustrated' };
const START = 0.30;     // reading where the reaction starts

export class MoodCore {
  constructor(model, { baseline, learn = true } = {}) {
    this.model = model;
    // a model trained on a subset of features: point its splits at the full vector
    if (model.features && model.features.join() !== FEATURES.join() && !model._remapped) {
      const ix = model.features.map(n => FEATURES.indexOf(n));
      for (const tr of model.trees) for (let i = 0; i < tr.f.length; i++) tr.f[i] = ix[tr.f[i]];
      model._remapped = true;
    }
    this.eng = new FeatureEngine(baseline);
    this.learn = learn;
    this.score = 0; this.label = null; this.reason = ''; this.cls = 'none';
    this.lastHigh = -Infinity; this.lastT = null; this.lastModelT = -Infinity;
    this.probs = null; this.feats = null; this.rule = null; this.ruleT = -Infinity; this.ruleHit = null; this.streak = 0; this.streakCls = null; this.newReading = false;
  }

  push(e) { this.eng.push(e); }

  reasonFor(cls, f) {
    const g = n => f[FEATURES.indexOf(n)];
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
  tick(now) {
    const dt = this.lastT === null ? 0.066 : Math.min(1, (now - this.lastT) / 1000);
    this.lastT = now;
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
    let target = 0, cls = 'none';
    if (this.probs) {
      this.model.classes.forEach((c, i) => {
        if (c === 'none') return;
        const thr = this.model.thresholds?.[c] ?? 0.65;
        const p = this.probs[i];
        const s = p <= START ? 0 : Math.min(1, (p - START) / Math.max(0.01, thr - START));
        if (s > target) { target = s; cls = c; }
      });
    }
    let label = UI_MOOD[cls], reason = cls !== 'none' ? this.reasonFor(cls, this.feats) : '';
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

  out(mood, now) {
    const alert = mood !== 'away' && now < (this.alertUntil ?? -1);
    if (alert) { mood = this.alertMood; }
    return {
      t: now, mood: mood === 'away' ? 'away' : alert ? mood : (this.score > 0 ? this.label : null),
      score: mood === 'away' ? this.score : this.score, alert, reason: alert ? this.alertReason : this.reason, source: this.cls,
      probs: this.probs ? Object.fromEntries(this.model.classes.map((c, i) => [c, this.probs[i]])) : null,
      features: this.feats,
    };
  }
}
