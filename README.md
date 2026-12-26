# framebudget

Animation that turns itself down when a device can't keep up. It measures the frames people actually get, finds out whether the main thread or the GPU is holding them back, and lowers the quality before the page stutters for long.

[![CI](https://github.com/eimaieros/framebudget/actions/workflows/ci.yml/badge.svg)](https://github.com/eimaieros/framebudget/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[![The demo: a cloud and particles, one bar per frame, and a line saying what is slow](.github/preview.webp)](https://rodrigofigueiredo.dev/framebudget/)

```js
import { FrameBudget } from 'framebudget';

new FrameBudget({
  onTierChange(tier, { cause }) {
    // tier: 'full', 'reduced' or 'minimal'
    if (cause === 'gpu') renderer.setPixelRatio({ full: 2, reduced: 1, minimal: 0.5 }[tier]);
    else particles.count = { full: 5000, reduced: 1500, minimal: 0 }[tier];
  },
}).start();
```

[**Try it →**](https://rodrigofigueiredo.dev/framebudget/) No dependencies, under 5 KB gzipped, TypeScript types included.

## Install

```bash
npm install github:eimaieros/framebudget
```

Or copy `src/`: it is plain ES modules. (`framebudget` on npm is someone else's package.)

With a loop of your own, call `frame()` in it instead of `start()`:

```js
gsap.ticker.add((time) => fb.frame(time * 1000));
```

## How it decides

**A frame is dropped when it misses its turn**, not when it is over budget. A perfect 60 Hz screen delivers a frame every 16.7 ms, and the budget is 16.667. So the line is just under one and a half frames, 24.7 ms at 60 fps. Just under, because 25 ms is exactly three frames of a 120 Hz screen or one of a Steam Deck at 40, and on the line itself chance would decide.

**Down fast, up slowly.** A tier goes down after 0.6 seconds with more than 20% of the frames dropped. It goes up after 4 seconds with less than 2%, and after 8 if that tier has failed before, or it would swing between the two for ever.

**CPU or GPU.** Once frames are being dropped, it times the main thread's part of each one: from the start of the frame until the scripts have run and the page is laid out. A `ResizeObserver` is told about new sizes at exactly that point, so a hidden 1-pixel element is enough to find it. If that part alone doesn't fit in a frame, the cause is `'cpu'`: draw fewer things. If it was done in time and the frame came late anyway, the cause is `'gpu'`: draw fewer pixels.

Timing the whole frame would be simpler, and wrong. Chrome makes the main thread wait for a busy GPU, so a slow shader looks like a slow script.

**A slow screen isn't a slow page.** An iPhone saving battery shows a frame every 33 ms. So does a page that needs 20 ms per frame, because it misses every other turn. The numbers are the same, and only the page should be turned down. framebudget lowers the tiers and looks: if the frames get faster it was the page. If nothing changes, it was the screen, so it measures against 33 ms from then on and gives the first tier back.

**Reduced motion wins.** While the visitor asks for less motion the tier stays at `minimal`, however good the frames are.

Time in a hidden tab doesn't count. On a device that is clearly small, or with Data Saver on, it starts lower, and the frames decide from there.

## The report

`fb.report()` at any time, and in `onTierChange` with the frames that caused it:

```js
{
  tier: 'reduced', fps: 30, medianMs: 33.3, p95Ms: 50.1,
  missRate: 0.71, cause: 'cpu', workMs: 24.6, cadenceMs: 16.7,
  slowestScript: { url: 'https://example.com/app.js', name: 'updateParticles', ms: 412 },
  // …
}
```

`workMs` is the main thread's part of the median frame, while it is being timed. `slowestScript` comes from the Long Animation Frames API: frames over 50 ms, in Chrome and Edge only. The rest works everywhere. All the fields are described in the types.

## API

| option | default | |
|---|---|---|
| `target` | `60` | frames per second to aim for |
| `onTierChange` | | `(tier, report) => {}`, also once at the start if that isn't `'full'` |
| `onReport` | | `(report) => {}`, every `reportEveryMs` |
| `reportEveryMs` | `1000` | |
| `respectReducedMotion` | `true` | |
| `adaptToDevice` | `true` | start lower on a small device |
| `followCadence` | `true` | look for a screen slower than the target |
| `timeEveryFrame` | `false` | time the main thread all the time, for a graph |
| `window` | `120` | how many frames to judge by |

| | |
|---|---|
| `fb.start()`, `fb.stop()` | its own loop |
| `fb.frame(ms)` | one frame of yours |
| `fb.tier`, `fb.report()`, `fb.last` | now, and the last frame for a graph |
| `new Hud(fb).mount()` | a small panel for development |
| `watchLayoutThrash(fn)` | runs `fn` and warns if it keeps reading layout right after changing a style |

`Clock`, `Sampler`, `Work`, `TierController`, `LongTasks` and `LongAnimationFrames` are exported too.

Whatever a browser doesn't have is left out of the report. Wrong options throw when you create it, not later.

## Tests

```bash
npm test                                          # the decisions, in Node
npx playwright install --only-shell chromium
npm run test:browser                              # a page slowed on the CPU, and on the GPU
```

## License

[MIT](LICENSE)
