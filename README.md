<p align="center">
  <img src="assets/readme/banner.svg" alt="Mouse Mood: a pointer moves across a page, its ring turns red when it rage-presses a locked Pay button and amber when it circles a toolbar" width="100%">
</p>

<p align="center">
  <b>Your users won't tell you a page is broken. Their mouse already does.</b><br>
  An 8 KB model that reads the pointer and says, live, when someone looks frustrated, confused, lost or stuck waiting.
</p>

<p align="center">
  <a href="https://msreeganeshnaik.github.io/MouseMood/">Try it on any site</a> ·
  <a href="demo/">Test store with planted traps</a> ·
  <a href="DOCUMENT.md">How it was built, every number</a>
</p>

---

This README is written in moods. Read whichever one fits how you feel right now.

## 😐 Neutral · *"What is this?"*

Mouse Mood sits quietly on a web page and watches **how** the pointer moves. It never reads **what** you type. Four times a second, an 8 KB tree model turns about fifty measures of motion into one of these readings:

| Reading | What it looks like in the mouse | What the cursor aura does |
|---|---|---|
| **Neutral** | Smooth reaches, steady reading | A thin ink ring |
| **Frustrated** | Rage presses, shaking, the same form sent twice | A tight red ring that throws sparks |
| **Confused** | Circling a control, hovering without pressing | A dashed amber ring with orbiting dots |
| **Lost** | Menu hopping, revisiting pages, scrolling up and down, Ctrl+F | A wide violet ring with a compass needle that never settles |
| **Waiting** | Pressed save, then nothing happened | A blue progress arc |
| **Away** | Tab hidden, or the pointer left the page | It fades out |

<p align="center">
  <img src="assets/readme/demo.gif" alt="The test store: the pointer presses a locked Pay button four times, the readout turns Frustrated with the reason '4 quick presses on one spot' and the pixel guides outline the button" width="760">
  <br><sub>Real recording. Four presses on a locked Pay button turn the reading Frustrated within a quarter of a second, with the reason in plain words.</sub>
</p>

## 🤔 Curious · *"How can a mouse know that?"*

```
pointer, presses, wheel, key kinds ─► sensor ─► 57 features over 8/15/30/60 s
                                                 │
                    fast rules every 66 ms ◄─────┤────► 240 shallow trees every 250 ms
                    (rage press, shake, circle)        (calibrated, one alert line per mood)
                                                 ▼
                               streak + latch + personal baseline
                                                 ▼
                                    { mood, score, reason }
```

- **It learns your normal.** Speed, wiggle and press rate are compared with *your own* baseline. That baseline is learned only while you look calm, so a fast mouser isn't mistaken for an angry one.
- **It prefers saying nothing.** Each mood only alerts above the line where, in testing, 99% of its alerts were right. Anything less confident stays Neutral.
- **It reads the page too.** Spinners, `aria-busy`, URL changes, error text and disabled buttons are picked up automatically. Your app can also say so directly with `mood.signal('busy')`.
- **It shows its work.** Every alert comes with a reason, such as "4 quick presses on one spot" or "hovering controls without pressing (2.9 s)".

<p align="center">
  <img src="assets/readme/session.svg" alt="One recorded bot session on a live practice site: pointer speed over 80 seconds, a blocked episode and a confused episode shaded, and Mouse Mood's alerts underneath matching both" width="100%">
  <br><sub>One real session on a site the model never trained on: what the bot was acting (shaded) against what Mouse Mood said (bottom lane).</sub>
</p>

## 😤 Frustrated · *"Just show me the honest numbers."*

Tested end to end, scoring exactly what a visitor would see:

| | Simulated people | 20 live websites, held-out sites |
|---|---|---|
| Alerts that were right | **98.1%** | **92.3%** |
| Calm time wrongly flagged | **0.55%** | **1.7%** |
| Episodes caught within 10 s | **83.6%** | **57.1%** |
| Time to first alert | **1.6 s** | **2.9 s** |

Live recall by mood (version 1): frustrated **97%**, confused **92%**, blocked **58%**, lost **33%**, waiting **5%**. Lost and waiting were nearly invisible to a pointer-only sensor. Version 2 adds context signals, dedicated lost features and more human bots to close that gap. [DOCUMENT.md](DOCUMENT.md) has every table, every trick and every caveat.

> All numbers come from simulated users and scripted bots on 20 public test-practice sites, not real people yet. The test store has a record-and-label mode for collecting the real sessions that will come next.

## 🧭 Lost · *"Where do I start?"*

**See it on any website:** open the [landing page](https://msreeganeshnaik.github.io/MouseMood/), paste a link, and it opens with Mouse Mood running. The first time, it asks you to add the small Chrome helper in `extension/`, because browsers don't let one site read inside another. A bookmarklet works too.

**Put it on your own site:**

```html
<script src="dist/model.js"></script>
<script src="dist/mouse-mood.js"></script>
<script>
  const mood = MouseMood.create({
    model: window.MOOD_MODEL,
    onChange: r => { if (r.alert) console.log(r.mood, r.reason); }
  });
  // optional, and it makes it much sharper:
  // mood.signal('busy') · mood.signal('idle') · mood.signal('blocked') · mood.signal('error') · mood.signal('progress')
</script>
```

**Or drop in the full readout, aura and pixel guides:** `<script src="dist/mouse-mood-hud.js"></script>`

**Build, train and test:**

```bash
./build.sh                                   # src → dist (esbuild)
node sim/simulate.js 600 1 data/a.csv        # simulated people with planted moods
python3 train/train.py data/a.csv --rounds 40 --leaves 7 --depth 3 --per-mood
node bench/agents.mjs 6 120                  # 5 bots × 20 practice sites, real Chrome
node bench/score.mjs model/mood.min.json     # score it the way a visitor would see it
```

## ⏳ Waiting · *"What's next?"*

1. Collect 30 to 50 real, labelled sessions with the test store's record mode, then re-tune on them.
2. Wire `mood.signal()` into real apps. Context lifts waiting and blocked the most.
3. Per-site calibration from a few minutes of calm traffic.
4. Test the away reading on live sites.

## 👋 Away · *"What does it take from me?"*

Nothing leaves the page. It records timing and position only, never key values, form contents or page text. A resubmitted form is recognised by an in-memory hash that is never stored. The one thing kept is your movement baseline, in your own browser's `localStorage`.

<details>
<summary><b>Clean-room note</b></summary>

Mouse Mood was built from scratch. An earlier commercial model was studied only to understand the idea. Its license forbids using its model, weights or outputs to train or evaluate a similar model, so none of its trees, weights, thresholds or predictions were used. Every label here comes from our own simulator and our own bots. Details are in [DOCUMENT.md §14](DOCUMENT.md#14-clean-room-and-licensing).
</details>

<p align="center"><br><sub>Built by <b>M. Sree Ganesh</b>, co-built with <b>Claude</b>.</sub></p>
