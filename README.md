# framebudget

**A runtime frame budget for animated websites.** It measures what the user
actually feels, and turns the animation down before they feel it.

[![CI](https://github.com/eimaieros/framebudget/actions/workflows/ci.yml/badge.svg)](https://github.com/eimaieros/framebudget/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![No dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![14.2 KB minified](https://img.shields.io/badge/minified-14.2%20KB-informational)

No dependencies. 14.2 KB minified, 4.5 KB gzipped. Ships TypeScript types.

[![framebudget: frame times per frame, with the quality tier dropping from full to reduced and back](.github/preview.webp)](https://rodrigofigueiredo.dev/framebudget/)

---

## Why this exists

Most award-winning websites score around 40 on Lighthouse. That isn't
incompetence — it's that nobody measures animation *after* it ships.

Every performance tool we have measures **loading**: LCP, CLS, TTFB, INP. Then
it stops. What happens over the next ninety seconds, while someone scrolls
through the work, is measured by nothing at all.

I built a portfolio with a WebGL background, a fluid simulation, 84 instanced
meshes and a 144-tile image mosaic, and held Lighthouse above 90. The
techniques that made that possible are folklore scattered across blog posts.
This library is those techniques, made measurable and automatic.

---

## Install

Straight from the repository. The `framebudget` on npm is a different package,
by someone else, first published in October 2026:

```bash
# Pinned to a release. Without the tag npm gives you whatever `main`
# is right now, which is not a dependency, it is a subscription.
npm install github:eimaieros/framebudget#v0.2.0
```

Or copy `src/` into your project. It's ES modules with no dependencies, so
there is nothing to build.

## Use

```js
import { FrameBudget } from 'framebudget';

const fb = new FrameBudget({
  target: 60,
  onTierChange(tier) {
    // 'full' | 'reduced' | 'minimal'
    renderer.setPixelRatio(tier === 'full' ? 2 : 1);
    particles.count = { full: 5000, reduced: 1500, minimal: 0 }[tier];
  },
}).start();
```

Already have an animation loop? Don't start a second one:

```js
gsap.ticker.add((time) => fb.frame(time * 1000));
```

The first caller-driven frame starts the optional task/frame observers too;
manual-loop reports carry the same diagnostics as `.start()` reports.

Read the numbers whenever you want:

```js
fb.report();
// { fps: 58.9, medianMs: 17.0, p95Ms: 41.2, missRate: 0.08,
//   cadenceMs: 16.7, samples: 120, discarded: 2, tier: 'reduced',
//   longTasks: 3, longestTaskMs: 214, longFrames: 2,
//   longestFrameMs: 96, blockingDurationMs: 44,
//   longestBlockingDurationMs: 31,
//   forcedStyleAndLayoutMs: 7, reducedMotion: false }
```

Development overlay:

```js
import { Hud } from 'framebudget';
if (import.meta.env.DEV) new Hud(fb).mount();
```

---

## The five decisions worth explaining

Everything here came out of a bug I actually shipped.

### 1. `requestAnimationFrame` lies in background tabs

rAF is suspended in background tabs, unfocused windows and power-saving mode.
A naive frame timer sees a 40-second gap when the tab comes back, concludes the
site catastrophically stalled, and drops quality to minimum — for a user who
just returned to a site that was fine.

`Clock` discards any interval over 250 ms as a *pause*, not slowness, and
returns `null` rather than a number. Returning `null` is deliberate: it forces
the caller to handle the absence of a measurement instead of letting a zero or
a huge value slide silently into the statistics.

### 2. The mean hides exactly what the user feels

59 frames at 16 ms and one at 200 ms averages to 19 ms. Looks healthy. But
nobody perceives an average — they perceive the 200 ms frame, and they call it
"the site is stuttering". Smoothness lives in the tail of the distribution.

`Sampler` keeps a sliding window and works in percentiles. **p95 answers the
question that matters: how bad is this when it goes bad?**

### 3. A dropped frame is not "over budget"

This one was a bug in my own first version. At 60 fps the budget is 16.667 ms,
and real displays deliver frames at 16.7 ms because of vsync rounding. Compared
directly against the budget, *every* frame failed, the miss rate read 100%, and
the controller degraded a site that was perfect.

A frame is only genuinely lost when it takes long enough to miss the **next**
vsync. Hence a 1.5× threshold — 25 ms at 60 fps, which is unambiguous, and
leaves normal jitter alone.

### 4. A slow display is not a slow page

An iPhone in Low Power Mode hands the page a frame every 33 ms. Against a
25 ms threshold that is a 100% miss rate, and the first version turned the
animation down on a phone that was running exactly as fast as it was allowed
to.

The obvious fix is to treat any steady slow rate as the display's rate. I
shipped that in the portfolio first, and it is wrong for a different phone: a
60 Hz screen whose frames take 20 ms to draw also delivers one every 33 ms,
because each frame misses a vsync and waits for the next. Same numbers,
opposite answer. That one should be turned down, because that is what gets it
back to 60.

Timing alone cannot separate the two, so the library tests it. When even the
fastest tenth of frames is slow, it drops tiers as it normally would and
watches. If the frames speed up, it was the page, and the lower tier stays. If
everything is down to `minimal` and the frames have not moved, it was never
the animation: that interval becomes the cadence (`report().cadenceMs`), a
frame only counts as dropped when it misses it, and the tier it started from
comes back straight away, without the regret penalty below. It costs a few
seconds at a lower tier on a capped display, once. When the display speeds up
again, the threshold goes back to the target.

`followCadence: false` turns this off and measures everything against
`target`.

### 5. Adaptive quality oscillates unless you fight it

Drop quality → performance improves → raise quality → performance degrades →
drop again. The animation pulses between two states, which is worse to look at
than either state on its own.

`TierController` uses three defences at once:

- **Asymmetric thresholds.** Degrade at 20% miss rate, recover at 2%. Being
  wrong while protecting costs little; being wrong while recovering costs a
  visible stutter.
- **Dwell time.** A condition must hold for a minimum interval to count.
  A single spike changes nothing.
- **Regret.** Failures are counted per tier. Climbing into a tier that has
  never failed takes 4 s of healthy frames; one that failed once takes 8 s,
  twice 12 s.

The constructor throws if `upMissRate >= downMissRate`, because without that
asymmetry there is no hysteresis and the controller is guaranteed to oscillate.

One thing measurement never overrules: `prefers-reduced-motion`. With it on,
the tier sits at `minimal` for as long as the setting stays on, however good
the frames are, and it follows the setting if the visitor changes it while the
page is open. Until November 2026 it only set the *starting* tier, and on a
fast device the controller climbed back to `full` within seconds. Pass
`respectReducedMotion: false` if your page handles reduced motion itself.

---

## Layout thrash detector

Development only. Wraps the properties that force synchronous layout and counts
read↔write alternations:

```js
import { watchLayoutThrash } from 'framebudget';

watchLayoutThrash(() => {
  for (const el of items) {
    const y = el.getBoundingClientRect().top;   // read  → forces layout
    el.style.transform = `translateY(${y}px)`;  // write → invalidates it
  }
});
// [framebudget] 9 layout read/write alternations (10 reads, 10 writes).
// Each one forces a recalculation. Batch all reads first, then write.
```

Ten elements, ten full layout recalculations per frame. No individual function
looks slow in a profile, and the site crawls.

---

## API

| | |
|---|---|
| `new FrameBudget(opts)` | `target`, `window`, `onTierChange`, `onReport`, `reportEveryMs`, `respectReducedMotion`, `adaptToDevice`, `followCadence` |
| `.start()` / `.stop()` | Self-driven rAF loop |
| `.frame(t)` | Feed a frame from your own loop |
| `.report()` | Current statistics |
| `.tier` | `'full' \| 'reduced' \| 'minimal'` |
| `new Hud(fb).mount()` | Development overlay |
| `watchLayoutThrash(fn)` | Forced-layout detector |

Building blocks are exported individually: `Clock`, `Sampler`, `TierController`,
`LongTasks`, `LongAnimationFrames`.

---

## Behaviour under absence

Every browser API used here is optional, and every one of them is missing
somewhere:

| Missing | What happens |
|---|---|
| `PerformanceObserver` / `longtask` | Long-task counters stay at zero. Nothing else changes. |
| `PerformanceObserver` / `long-animation-frame` | Long-frame, blocking and forced-layout counters stay at zero. |
| `requestAnimationFrame` | `start()` becomes a no-op. `frame()` still works. |
| `matchMedia` | `reducedMotion` reads `false`. |
| `document` | The HUD refuses to mount. The library still measures. |

Nothing throws because a browser is old. The only things that throw are
programming errors, at construction time, where you can still fix them:
a `target` of zero, a window of two frames, thresholds that guarantee
oscillation.

---

## Tests

```bash
npm test      # node:test, no framework
npm run types # tsc --strict --checkJs over the JavaScript source
npm run check # both
```

70 tests. The suite is written around the failure modes, not the happy path —
vsync jitter, background suspension, single spikes, oscillation, a 30 Hz
display that must not be mistaken for a slow page (and the reverse), and the
sentinel bug where `0` was used to mean "not started" on a clock that legally
starts at zero.

The source is JavaScript; the `.d.ts` files are generated from its JSDoc by
`tsc --emitDeclarationOnly` and are not committed — generated output kept
beside its source is how the two end up disagreeing. `prepare` runs the
generation on install, so a git dependency gets its types built on the way in.

---

## Contributing

Issues and pull requests are welcome. `npm test` runs the suite.

## Licence

MIT © [Rodrigo Figueiredo](https://rodrigofigueiredo.dev)
