# Mouse Mood: how it was built, measured and improved

This document records how Mouse Mood was made. It covers the method, every number, the tricks, the data and the limits. The order follows the build: goal, architecture, sensor, features, rules, model, simulator, live bench, training, compaction, evaluation, results, the v2 accuracy push, caveats and licensing, and next steps.

---

## 1. Goal and what "99%" means

Mouse Mood reads how someone uses the mouse and keyboard on a web page. From that, it says whether they look **calm**, **frustrated**, **blocked**, **confused**, **lost**, **waiting** or **away**. Scope is desktop only: mouse plus keyboard. Touch and trackpad gestures are out of scope.

The target was "99% accuracy minimum". Raw accuracy is a misleading measure here, because a model that always answers "calm" already scores above 90%. We therefore defined 99% on the things a site owner actually feels:

| Metric | Definition | Target |
|---|---|---|
| Alert precision | Of all alerts shown, the share that fell inside a real episode | ≥ 99% |
| Calm-time flagged | Share of calm time during which an alert was showing | ≤ 1% |
| Away | Correctly reports a hidden tab, a pointer that left, or long stillness | ≥ 99% (rule-based) |
| Episode recall | Share of episodes alerted within 10 s of their start | as high as possible |
| Latency | Seconds from episode start to the first alert | as low as possible |

The model is allowed to **abstain**. When it is unsure it shows "Neutral", so that the alerts it does show can be trusted. Recall is the number we trade away to keep precision high.

## 2. Architecture

```
 browser events ──► sensor.js ──► FeatureEngine (features.js) ──► fast rules (rules.js, every 66 ms)
                                        │                               │
                                        └──► GBDT trees (runtime.js, every 250 ms)
                                                                        ▼
                                             MoodCore (mood.js): thresholds, streaks, latch, smoother
                                                                        ▼
                                                 { mood, score, alert, reason, probs }
                                                                        ▼
                                          HUD readout (hud.js) + cursor aura (aura.js)
```

| File | Job |
|---|---|
| `src/sensor.ts` | Listens to the page and emits small event objects. It records no text and no keys beyond their kind. |
| `src/features.ts` | A rolling feature engine: 57 features over 8, 15, 30 and 60 s windows, some relative to a personal baseline. |
| `src/rules.ts` | Hand-written fast rules for unmistakable patterns. |
| `src/runtime.ts` | Loads the compact model format and evaluates the trees. |
| `src/mood.ts` | MoodCore: runs rules and model, applies per-class thresholds, streak, latch and smoothing, and writes the reason text. |
| `src/index.ts` | Public API: `MouseMood.create({model, onChange})`. It also saves the baseline to localStorage. |
| `src/hud.ts` | A floating, draggable readout in shadow DOM that mounts itself. |
| `src/aura.ts` | The cursor aura: a spring-follow ring whose shape shows the mood. |
| `src/types.ts` | Shared types and the one copy of the mood labels and colours. |
| `sim/simulate.js` | Synthetic users with planted episodes. This is the main training data. |
| `bench/agents.mjs` | Scripted bots that drive real Chrome on 20 public practice sites. |
| `bench/score.mjs` | Scores any model end to end on recorded live sessions. |
| `train/train.py` | LightGBM training, calibration, thresholds and export. |
| `extension/` | A Chrome MV3 extension that injects the HUD into any site pasted on the landing page. |

## 3. The sensor (privacy first)

Events, all timestamped with `performance.now()`:

| Event | Fields | Notes |
|---|---|---|
| `move` | x, y, `c` over a clickable element, `n` over navigation (v2) | pointermove; coalesced |
| `press` | x, y, `k` = ok / nothing / disabled, `near` | `near` means within 30 px of a control |
| `wheel` | dy | |
| `key` | `k` = char / del / enter / find (v2) | **No key values are ever recorded** |
| `invalid` | | Native `invalid` events and `aria-invalid="true"` |
| `resubmit` | | The same form was sent again with the same content. The content is hashed in memory only. |
| `app` | `s` = progress / nav / blocked / error / busy / idle, `u` page id (v2) | From `mood.signal()` or detected automatically (v2) |
| `leave` / `enter` / `hidden` / `visible` | | Used by the away rule |

**Fixes found on live sites:**
- The MutationObserver used to attach before `documentElement` existed, which threw at document start and killed all events. It now waits for DOMContentLoaded.
- Capture `mouseleave` fired for every child element and caused false "away" readings. It was replaced with `mouseout`/`mouseover` where `relatedTarget` is null.

## 4. Features (57)

The engine bins movement into 50 ms bins and computes the features below on every tick.

| Group | Features |
|---|---|
| Movement, 8 s | spd_mean, spd_p90, active_ratio, path_eff, rev_rate, shake_max, turn_rate, circ3, circ8, submove_rate, hover_ctrl, idle_now, bbox8 |
| Presses | press8, burst, nothing8, disabled8, disabled30, nearmiss8, press30, press60, since_press, press_since_progress, press_trend |
| Scroll | wheel8, scroll_rev15, scroll_abs15, scroll_eff15 |
| Keys and forms | keys8, del_ratio15, invalid30, resubmit60 |
| App context | since_progress, nav15, nav60, step_time, app_blocked, app_errors60, app_busy |
| Wandering | cells30, revisits30 (a 100 px grid of cells visited and revisited) |
| Slow, 30 s | spd_mean30, rev_rate30 |
| Baseline-relative | spd_rel, rev_rel, press_rel, active_rel |
| **v2 "lost" set, 60 s** | nav_hover15, nav_hover60, pages60, page_revisits60, scroll_rev60, scroll_abs60, find60, cells60, revisits60, press60_ok |

**Personal baseline.** Each person moves differently. The baseline is an exponential average learned **only while the reading is calm**. Its rate is `1/min(1200, 8 + nCalm)`: the warm-up is fast, so it adapts within seconds, and it then settles into a slow average. The baseline is saved to localStorage every 10 s. Feature compute costs about 0.29 ms per reading.

## 5. Fast rules (every 66 ms)

| Rule | Fires when | Mood |
|---|---|---|
| Disabled press | A press on a disabled control | blocked |
| Rage press | 3 or more quick presses within 40 px inside 1 s | frustrated |
| Dead presses | 3 or more presses on nothing | frustrated |
| Shake | 5 or more direction reversals at speed | frustrated |
| Circling | 1.6 or more loops at a speed above 80 px/s | confused |
| Away | Tab hidden, pointer out, or still for more than 45 s with no keys or wheel for 30 s | away |

A rule with strength 0.8 or higher raises an alert immediately and supplies its own reason text, for example "4 quick presses on one spot".

## 6. The model

- **Type:** LightGBM multiclass gradient-boosted trees with 6 classes: none, blocked, lost, confused, waiting, frustrated. "Blocked" shows as Frustrated in the UI.
- **Size chosen:** 40 rounds × 6 classes = **240 trees**, 7 leaves, depth 3.
- **Params:** learning rate 0.12, min_data_in_leaf 80, feature_fraction 0.8, bagging 0.8 every round, L2 2.0, max_bin 63, seed 7.
- **Class weights:** balanced, square-rooted, so the rare moods count without drowning calm.
- **Calibration:** a temperature is fitted on validation over a grid from 0.6 to 2.5. The current model uses T = 0.65.
- **Per-class threshold:** the lowest probability that gives at least 99% precision on validation, with at least 30 fires, searched from 0.40 to 0.99. Current values: blocked 0.80, lost 0.99, confused 0.86, waiting 0.88, frustrated 0.76.

**MoodCore decision logic:**
1. The trees run every 250 ms.
2. An alert needs the model at or above its class threshold on **2 consecutive readings** (the streak), or a rule with strength 0.8 or higher.
3. An alert is **latched for 1.5 s** so it doesn't flicker.
4. The displayed score is smoothed: rise τ 0.1 s, hold 1 s, decay τ 3 s, or 30 s while the pointer is still.
5. The model's feature list is mapped to the engine's by **name**. Models trained on a subset of features therefore still run. Before this fix, a feature-index mismatch made the top-k models score garbage on live sites.

## 7. Compaction tricks (small and fast)

| Trick | Effect |
|---|---|
| `mm-gbdt-2` format: one threshold table per feature (`tabs`), with nodes pointing into it | Each threshold is stored once instead of in every node |
| Leaves stored as integers ×1000 | Shorter JSON, with no measurable loss |
| All trees in one flat int array `[nInternal, nLeaves, (f, tIdx, l, r)×nI, leaves×nL]` | No per-tree object overhead |
| Depth 3, 7 leaves | Shallow trees compress well and evaluate in about 9 µs |
| max_bin 63 | Fewer distinct thresholds, so smaller tables |

**Parity:** the JS runtime matches Python to within 9.4e-6 in probability, and argmax agreed on 200 of 200 test rows.

**Size grid** (sim test set; P = alert precision, Calm = calm time flagged, R = recall):

| Rounds × leaves × depth | Features | P | Calm | R | Gzip |
|---|---|---|---|---|---|
| 60×15×4 | all | 99.07% | 0.52% | 94.2% | 21.8 KB |
| **40×7×3 (chosen)** | all | 99.15% | 0.45% | 91.8% | **7.7 KB** |
| 40×7×3 | top 24 | 99.4% | 0.31% | 89.4% | 7.3 KB |
| 30×7×3 | top 20 | — | — | 88.8% | 5.7 KB |
| 25×4×2 | top 16 | — | — | 85.4% | 2.8 KB |

The final shipped model is 25.6 KB raw and **8.5 KB gzip**. The runtime JS is 15.7 KB raw and 6.2 KB gzip.

## 8. Data

We had no real user data, so the data comes from two sources, both labelled by us:

### 8.1 Simulator (`sim/simulate.js`)
- **Seeded xorshift RNG.** Every session can be reproduced from its seed.
- **Personas:**
  - speed 0.35–2.25×
  - tremor 0.2–3.0 px
  - polling rate 60, 75, 125 or 144 Hz
  - pause, curvature and overshoot vary per persona
  - typing gap 110–310 ms
  - 60% of personas use an app that sends `mood.signal`
- **Motion model:** minimum-jerk reaches with a curved path, tremor noise, and an occasional overshoot followed by a correction.
- **Calm behaviours:** task, form, read, explore, fast and fidget.
- **Planted episodes, with durations in seconds:**
  - frustrated 6–22
  - blocked 12–40
  - confused 8–25
  - lost 15–45
  - waiting 6–20
- **Labels:**
  - −1 (ignored) for the first 1.5 s of an episode and for the **8 s after it ends**, because a real person is still unsettled in that window
  - 0 for calm
  - the class id inside an episode
- **Sets:**
  - training: seeds 1–600 (data/a.csv, data/b.csv)
  - test: seeds 100001–100200 (data/test.csv)
  - end-to-end eval: seeds 200001 and up
- **Sessions** last 240 s and are featurized every 250 ms, starting 3 s in.

### 8.2 Live bench (`bench/agents.mjs`)
- **20 public practice sites.** We only use test and practice sites built for automation, and we keep the load gentle:
  - saucedemo, the-internet (dynamic controls), demoqa text-box, automationexercise
  - practicetestautomation login, playwright todomvc, parabank, OrangeHRM demo
  - expandtesting, uitestingplayground, Tricentis demo web shop, eviltester test pages
  - automationintesting.online, webdriveruniversity, selenium web-form, testautomationpractice blogspot
  - todomvc react, bonigarcia web-form, globalsqa banking, qa-practice
- **5 bots** with different hands:

| Bot | Speed | Tremor | Polling | Overshoot | Typing gap |
|---|---|---|---|---|---|
| steady | 1.0 | 0.6 | 60 Hz | 0.2 | 160 ms |
| speedy | 1.9 | 0.4 | 90 Hz | 0.35 | 90 ms |
| careful | 0.45 | 1.8 | 60 Hz | 0.1 | 300 ms |
| jittery | 1.1 | 2.6 | 75 Hz | 0.6 | 140 ms |
| glider | 0.7 | 0.3 | 60 Hz | 0.05 | 200 ms |

- **Different motion from training.** Bots move with Bezier curves and sine easing on purpose, which is different from the simulator's minimum-jerk motion. That makes the live test a real out-of-distribution check.
- **Engine:** puppeteer-core drives headless Chrome. The real sensor bundle is injected with `evaluateOnNewDocument`, and events are flushed through `exposeFunction`.
- **Session plan:** about 12–18 s calm, episode A, 12–20 s calm, episode B, then calm until 120 s. Episodes rotate so every site sees every mood across its 5 bots.
- **Ground truth** is the driver's own episode start and end timestamps.
- **v1 run:** 100 sessions, of which 91 were usable:
  - uitestingplayground failed on a certificate name error
  - globalsqa had 3 errors
  - blogspot had 1 error

## 9. Evaluation method

- **End to end.** We score MoodCore's real output (rules, trees, thresholds, streak, latch) over time, not single windows.
- **Episode recall:** an episode counts as caught if an alert of the right family fires within 10 s of its start.
- **Precision:** of alert time, the share inside a real episode, counting a grace window after each episode.
- **Calm flagged:** the share of calm time with any alert showing.
- **Cross-site split, so the model is tested on sites it never saw:**
  - Fold 1 trains on even-indexed sites and tests on odd ones.
  - Fold 2 is the reverse.
  - Each fold also trains on all the simulator data.

## 10. Results v1

### 10.1 Simulator

| Model | Precision | Calm flagged | Caught | Latency |
|---|---|---|---|---|
| First sim model (60×15), with app signals | 98.1% | 0.81% | 93.9% | — |
| Same, no app signals | 97.9% | 0.77% | 79.0% | — |
| **Final v1 (240 trees), end to end** | **98.11%** | **0.55%** | **83.6%** | **1.59 s** |
| Final v1, window level (test set) | 99.61% | 0.18% | 81.9% | — |

### 10.2 Live sites (held-out cross-site)

| Stage | Precision | Calm flagged | Caught |
|---|---|---|---|
| Sim-only model on all 91 live sessions | 79.2% | 5.5% | 55% |
| Folds before persona widening | 86.8% / 91.0% | 4.15% / 2.05% | 67% / 56% |
| Fold 1 after widening and fast baseline (latency 2.77 s) | 93.8% | 1.41% | 61.4% |
| Fold 2 after widening and fast baseline (latency 3.07 s) | 90.9% | 2.0% | 53.2% |
| **Combined v1** | **≈92.3%** | **1.7%** | **57.1% (104/182)** |

**Live recall by mood (v1):**

| Mood | Caught | Recall |
|---|---|---|
| frustrated | 36/37 | 97% |
| confused | 33/36 | 92% |
| blocked | 21/36 | 58% |
| lost | 12/36 | 33% |
| waiting | 2/37 | 5% |

**What fixed the biggest v1 problems:**
- Calm false alarms came from the smoother lingering after an episode (2.55% calm flagged). Three changes fixed it: alerts now need current evidence (the latch), labels skip 8 s after an episode, and an alert needs a 2-reading streak. Sim calm flagged dropped to 0.81%.
- The "careful" bot moved outside every simulated persona, so its calm was read as confused. Widening the persona ranges and adding the fast baseline warm-up fixed it.

**Why 57% and not more:** waiting and lost were nearly invisible to a sensor that sees only the pointer. A silent save looks like reading. Wandering through a site looks like browsing.

## 11. v2 accuracy push

The idea is to stop guessing from the pointer alone and read the page's context too.

1. **Context signals, automatic on any site** (`sensor.js` v2):
   - Spinners, `aria-busy`, `[role=progressbar]` and loading classes are polled every 400 ms and turned into `busy` and `idle` events.
   - URL changes become `nav` events carrying a page-id hash `u`. So do opened `<summary>`, `aria-expanded` and tab controls.
   - When error or alert text appears (MutationObserver on error and alert selectors), an `error` event fires, throttled to one per second.
   - Fallback progress fires only for **submit** buttons, 1.5 s after the press if no error appeared. In v1 every press counted, which hid waiting.
   - Moves over navigation regions carry `n=1`. Ctrl or Cmd+F becomes a `find` key.
   - A site that calls `mood.signal()` switches off the automatic busy detection, because its own signals are better.
2. **Dedicated "lost" features with a 60 s lookback:** time hovering over navigation, distinct pages, page revisits, 60 s scroll reversals and distance, find use, 60 s cell revisits, and successful presses.
3. **More human bots:**
   - lost: hovering along menus without choosing, revisiting sections, the back button, Ctrl+F, scrolling up and down
   - calm: reading pauses and hesitation before a press
4. **Simulator taught the same signals:** nav-region flag, page ids with revisits, find keys, automatic spinners on about half the waiting episodes in apps without signals, error text in about half of the failed submits, and submit-only fallback progress.
5. **Per-mood thresholds:** frustrated, blocked and confused keep a 99% precision target. Lost and waiting use 97%, because they matter more when caught at all.
6. **Re-scored on the same held-out split.** The v1 fold models are also re-scored on the new runs, so before and after use the same sessions.

### 11.1 v2 results

Same held-out split as v1: a fold model never saw the sites it is scored on. Both v1 and v2 are scored on the same new v2 runs (100 sessions, 92 usable), with the same v2 sensor and the same MoodCore. Only the trees differ. 40 rounds × 7 leaves × depth 3 in every case.

| Model | Fold 1 (odd sites): precision / calm flagged / caught | Fold 2 (even sites): precision / calm flagged / caught | Caught, both folds |
|---|---|---|---|
| **v1 trees (shipped)** | **89.6% / 0.99% / 62.2%** | **82.0% / 3.09% / 53.2%** | **57.6% (106/184)** |
| v2, per-mood thresholds (lost and waiting at 97%) | 74.3% / 7.71% / 68.9% | 65.9% / 9.13% / 55.3% | 62.0% |
| v2, all thresholds at 99% | 84.7% / 2.98% / 61.1% | 66.9% / 8.06% / 53.2% | 57.1% |
| v2 + one-off presses on always-disabled controls taught as calm | 87.9% / 1.70% / 57.8% | 80.5% / 3.53% / 50.0% | 53.8% |

**What we learned:**
- **Per-mood thresholds backfire.** Dropping lost to 97% doubled lost recall on fold 1 (6 → 12 of 18), but most of the new alerts fired in calm time. Calm flagged rose to 7.7%.
- **The biggest false alarm was one press on a disabled field.** selenium.dev's web form has a permanently disabled input. A calm bot pressed it once, and the trees called that "blocked" for up to 30 s, because that page never gives a progress signal. It cost 31% calm flagged on that site alone.
- **Teaching the simulator that fix moved the trade-off, not the total.** Calm flagged went down, but blocked recall went down with it.
- **Waiting is still invisible** (2 of 37 caught). The practice sites show no spinner during the bots' waits, so the pointer is all there is, and a wait looks like reading.
- **Replacing "presses since progress" with "presses on a spot already pressed" changed nothing measurable.** It was reverted.

**Decision:** v1 trees stay live. No v2 variant beat them on the held-out sites. The v2 sensor and context signals stay in, since they are what a page that calls `mood.signal()` benefits from. The next real gain needs data the bots can't fake: recorded human sessions with self-reported labels (the demo's record-and-label mode).

Honesty note: the failing sites were diagnosed using the held-out runs. Any further tuning should hold out a fresh run, or the numbers will flatter the model.

## 12. Cursor aura

A ring follows the pointer on a critically damped spring. The step uses the exact closed form, so it stays stable at any frame time. A naive Euler step blew up at 60 fps. The ring's shape shows the mood:

| Mood | Look |
|---|---|
| calm | thin ink ring at 45% opacity |
| frustrated | tight red ring with a small tremor and six sparks flicking outward |
| confused | dashed amber ring turning slowly, with three orbiting dots |
| lost | wide violet ring with a compass tick that drifts and never settles |
| waiting | faint blue track with a progress arc |
| away | fades out |

Its fill and size grow with the model's score. Reduced motion turns off the tremor, sparks and spring lag. The canvas sleeps when nothing changes. The aura adds about 2 KB gzip.

## 13. Caveats

- **No real humans yet.** All numbers come from simulated users and scripted bots. Real people will differ, and the record-and-label mode in the demo exists to collect real sessions.
- Bots act out moods; they don't feel them. A model that scores well on bots has learned the behaviours we planted.
- Live sites change, so reruns are not perfectly repeatable.
- Away is rule-based and was not tested live.
- The cross-site split has 10 sites per side. The numbers carry a few points of noise.

## 14. Clean room and licensing

The original MoodRecognition model (v0.4, license v1.8) was used only to understand what such a product does. Clause 4.3 of its license forbids using its model, weights or outputs to train, distil or evaluate a similar model. Therefore:
- None of its trees, weights, thresholds or feature definitions were copied.
- None of its predictions were used as labels or as a benchmark.
- Every label here comes from our own simulator seeds or our own bots' timestamps.
- The cursor aura is our own design. Only the idea of a cursor-side visual was taken as inspiration.

## 15. Next steps

1. Collect 30–50 real sessions with the record-and-label mode, then fine-tune and re-threshold on them.
2. Add `mood.signal()` calls on sites we control. Context lifts waiting and blocked recall the most.
3. Per-site threshold calibration from a few minutes of calm traffic.
4. Test away live: tab switches and walking away.
