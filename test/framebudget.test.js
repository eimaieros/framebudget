import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FrameBudget } from '../src/index.js';

/** Feeds n frames of ms each, returning the final timestamp. */
function run(fb, ms, n, t0 = 0) {
  let t = t0;
  for (let i = 0; i < n; i++) { t += ms; fb.frame(t); }
  return t;
}

test('healthy 60 fps is not degraded', () => {
  const fb = new FrameBudget({ target: 60 });
  run(fb, 16.7, 300);
  const r = fb.report();
  assert.equal(fb.tier, 'full', '16.7 ms at 60 fps is perfect, not a failure');
  assert.equal(r.missRate, 0);
  assert.ok(r.fps > 59 && r.fps < 61);
});

/**
 * Feeds n frames whose duration depends on the tier, the way real load does:
 * the tiers exist because the lower ones cost less to draw.
 * @param {Record<string, number>} cost ms per frame, by tier
 */
function runLoaded(fb, cost, n, t0 = 0) {
  let t = t0;
  for (let i = 0; i < n; i++) { t += cost[fb.tier]; fb.frame(t); }
  return t;
}

test('the threshold tolerates vsync jitter', () => {
  // This test exists because of a real bug: comparing 16.7 against 16.667
  // gave a 100% miss rate and degraded a site that was perfect.
  const fb = new FrameBudget({ target: 60 });
  run(fb, 20, 300);
  assert.equal(fb.report().missRate, 0, '20 ms has not yet missed the next vsync');
  // Read before the controller has had time to act on it: what happens next
  // depends on whether turning the tier down moves the frames (see below).
  const fb2 = new FrameBudget({ target: 60 });
  run(fb2, 30, 40);
  assert.ok(fb2.report().missRate > 0.9, '30 ms has');
});

test('it degrades under load and recovers slowly', () => {
  const changes = [];
  const fb = new FrameBudget({ target: 60, onTierChange: (t) => changes.push(t) });
  let t = run(fb, 16.7, 200);
  assert.equal(fb.tier, 'full');

  t = runLoaded(fb, { full: 50, reduced: 40, minimal: 16.7 }, 800, t);
  assert.equal(fb.tier, 'minimal', 'sustained load reaches minimal');
  assert.equal(fb.report().cadenceMs, 1000 / 60, 'the frames moved, so it was the page');

  t = run(fb, 16.7, 2000, t);
  assert.ok(fb.tier !== 'minimal', 'it recovers');
  assert.deepEqual(changes.slice(0, 2), ['reduced', 'minimal']);
});

test('each tier is judged on its own frames', () => {
  // The window used to keep the frames that caused a drop, so the next tier
  // was judged on them and fell too: full went straight to minimal on a page
  // that one step had already fixed.
  const changes = [];
  const fb = new FrameBudget({ target: 60, onTierChange: (t) => changes.push(t) });
  runLoaded(fb, { full: 45, reduced: 16.7, minimal: 16.7 }, 400);
  assert.equal(fb.tier, 'reduced');
  assert.deepEqual(changes, ['reduced']);
});

test('a display capped at 30 Hz is recognised, and the tier comes back', () => {
  // Low Power Mode on an iPhone: every frame at 33 ms, whatever is drawn.
  const changes = [];
  const fb = new FrameBudget({ target: 60, onTierChange: (t) => changes.push(t) });
  run(fb, 1000 / 30, 600);
  const r = fb.report();
  assert.equal(fb.tier, 'full', 'turning it down changed nothing, so it came back');
  assert.ok(Math.abs(r.cadenceMs - 1000 / 30) < 1);
  assert.equal(r.missRate, 0, 'at its own cadence, every frame is on time');
  assert.deepEqual(changes, ['reduced', 'minimal', 'full']);
});

test('a page slow enough to miss every vsync is not mistaken for a capped display', () => {
  // Same 33 ms frames on a 60 Hz phone, but these come from 20 ms of work per
  // frame, so the lower tiers draw in time. From timing alone it looks exactly
  // like the test above; only turning the tier down tells them apart.
  const fb = new FrameBudget({ target: 60 });
  runLoaded(fb, { full: 1000 / 30, reduced: 1000 / 30, minimal: 16.7 }, 600);
  assert.equal(fb.tier, 'minimal');
  assert.equal(fb.report().cadenceMs, 1000 / 60);
});

test('when the display speeds up again, a slow frame counts as a miss again', () => {
  const fb = new FrameBudget({ target: 60 });
  let t = run(fb, 1000 / 30, 600);
  assert.ok(fb.report().cadenceMs > 30);
  t = run(fb, 16.7, 200, t);
  assert.equal(fb.report().cadenceMs, 1000 / 60, 'Low Power Mode switched off');
  assert.equal(fb.dropMs, 25);
});

test('already at the bottom, a steady slow interval is taken as the floor', () => {
  const changes = [];
  const fb = new FrameBudget({ target: 60, onTierChange: (t) => changes.push(t) });
  fb.controller.tier = 'minimal'; // as a device hint would leave it
  run(fb, 1000 / 30, 600);
  assert.ok(Math.abs(fb.report().cadenceMs - 1000 / 30) < 1);
  assert.equal(fb.tier, 'full', 'measured against 30 Hz, the tiers above are fine');
  assert.deepEqual(changes, ['reduced', 'full']);
});

test('followCadence: false measures everything against the target', () => {
  const fb = new FrameBudget({ target: 60, followCadence: false });
  run(fb, 1000 / 30, 600);
  assert.equal(fb.tier, 'minimal');
  assert.equal(fb.report().cadenceMs, 1000 / 60);
});

test('a rate far below any display is never taken for a cadence', () => {
  const fb = new FrameBudget({ target: 60 });
  run(fb, 80, 600);
  assert.equal(fb.tier, 'minimal');
  assert.equal(fb.report().cadenceMs, 1000 / 60, '12 fps is a page in trouble');
});

test('it decides nothing without enough samples', () => {
  const fb = new FrameBudget({ target: 60 });
  run(fb, 100, 5);
  assert.equal(fb.tier, 'full', 'five bad frames are not a verdict');
});

test('the report invents nothing before it starts', () => {
  const r = new FrameBudget().report();
  assert.equal(r.samples, 0);
  assert.equal(r.fps, 0);
  assert.equal(r.tier, 'full');
});

test('caller-driven frame() starts diagnostic observers exactly once', () => {
  const fb = new FrameBudget();
  const started = [];
  fb.longTasks.start = () => started.push('tasks');
  fb.longFrames.start = () => started.push('frames');

  fb.frame(0);
  fb.frame(16.7);

  assert.deepEqual(started, ['tasks', 'frames']);
});

test('the public report exposes every long-frame aggregate it measures', () => {
  const fb = new FrameBudget();
  fb.longFrames.longestMs = 90;
  fb.longFrames.blockingMs = 40;
  fb.longFrames.longestBlockingMs = 25;
  fb.longFrames.forcedStyleAndLayoutMs = 7;
  const report = fb.report();

  assert.equal(report.longestFrameMs, 90);
  assert.equal(report.blockingDurationMs, 40);
  assert.equal(report.longestBlockingDurationMs, 25);
  assert.equal(report.forcedStyleAndLayoutMs, 7);
});

test('an invalid target is rejected up front', () => {
  assert.throws(() => new FrameBudget({ target: 0 }), RangeError);
  assert.throws(() => new FrameBudget({ target: -1 }), RangeError);
});

test('a non-finite target is rejected up front', () => {
  assert.throws(() => new FrameBudget({ target: Infinity }), RangeError);
  assert.throws(() => new FrameBudget({ target: Number.NaN }), RangeError);
});

test('an invalid reporting interval is rejected up front', () => {
  assert.throws(() => new FrameBudget({ reportEveryMs: 0 }), RangeError);
  assert.throws(() => new FrameBudget({ reportEveryMs: Infinity }), RangeError);
});

test('start() without requestAnimationFrame does not throw', () => {
  const fb = new FrameBudget();
  assert.doesNotThrow(() => fb.start().stop());
});

test('start() can be retried when requestAnimationFrame appears later', () => {
  const oldRaf = globalThis.requestAnimationFrame;
  const oldCancel = globalThis.cancelAnimationFrame;
  try {
    delete globalThis.requestAnimationFrame;
    const fb = new FrameBudget();
    fb.start();

    let scheduled = 0;
    globalThis.requestAnimationFrame = () => (++scheduled, 7);
    globalThis.cancelAnimationFrame = () => {};
    fb.start();
    assert.equal(scheduled, 1, 'the no-rAF attempt must not leave it marked running');
    fb.stop();
  } finally {
    if (oldRaf) globalThis.requestAnimationFrame = oldRaf;
    else delete globalThis.requestAnimationFrame;
    if (oldCancel) globalThis.cancelAnimationFrame = oldCancel;
    else delete globalThis.cancelAnimationFrame;
  }
});

test('requestAnimationFrame is invoked with the browser global as receiver', () => {
  const oldRaf = globalThis.requestAnimationFrame;
  const oldCancel = globalThis.cancelAnimationFrame;
  try {
    globalThis.requestAnimationFrame = function () {
      assert.equal(this, globalThis);
      return 9;
    };
    globalThis.cancelAnimationFrame = () => {};
    new FrameBudget().start().stop();
  } finally {
    if (oldRaf) globalThis.requestAnimationFrame = oldRaf;
    else delete globalThis.requestAnimationFrame;
    if (oldCancel) globalThis.cancelAnimationFrame = oldCancel;
    else delete globalThis.cancelAnimationFrame;
  }
});

/**
 * A stand-in for matchMedia('(prefers-reduced-motion: reduce)') that can be
 * flipped while a test runs, the way the operating system setting can.
 * @param {boolean} matches
 */
function motionSetting(matches) {
  const listeners = new Set();
  const query = {
    matches,
    addEventListener: (_type, fn) => listeners.add(fn),
    removeEventListener: (_type, fn) => listeners.delete(fn),
  };
  const g = /** @type {any} */ (globalThis);
  const before = g.matchMedia;
  g.matchMedia = () => query;
  return {
    set(value) {
      query.matches = value;
      for (const fn of [...listeners]) fn({ matches: value });
    },
    listening: () => listeners.size,
    restore() {
      g.matchMedia = before;
    },
  };
}

test('reduced motion holds minimal even when every frame is perfect', () => {
  const setting = motionSetting(true);
  try {
    const fb = new FrameBudget({ target: 60 });
    assert.equal(fb.tier, 'minimal');
    run(fb, 16.7, 3000);
    assert.equal(fb.tier, 'minimal', 'it used to climb back to full within seconds');
    assert.equal(fb.report().missRate, 0, 'frames are still measured');
  } finally {
    setting.restore();
  }
});

test('turning reduced motion on mid-session drops to minimal at once, and off lets it climb', () => {
  const setting = motionSetting(false);
  try {
    const changes = [];
    const fb = new FrameBudget({ target: 60, onTierChange: (t) => changes.push(t) });
    let t = run(fb, 16.7, 200);
    assert.equal(fb.tier, 'full');

    setting.set(true);
    assert.equal(fb.tier, 'minimal');
    assert.deepEqual(changes, ['minimal']);
    t = run(fb, 16.7, 2000, t);
    assert.equal(fb.tier, 'minimal');

    setting.set(false);
    run(fb, 16.7, 2000, t);
    assert.equal(fb.tier, 'full', 'measurement takes over again');

    fb.stop();
    assert.equal(setting.listening(), 0, 'stop() lets go of the listener');
  } finally {
    setting.restore();
  }
});

test('a cadence experiment in progress never overrules reduced motion', () => {
  const setting = motionSetting(false);
  try {
    const fb = new FrameBudget({ target: 60 });
    let t = run(fb, 1000 / 30, 60);
    assert.equal(fb.tier, 'reduced', 'the experiment has started');

    setting.set(true);
    t = run(fb, 1000 / 30, 600, t);
    assert.equal(fb.tier, 'minimal', 'it would have restored full');
    assert.ok(Math.abs(fb.report().cadenceMs - 1000 / 30) < 1, 'and still learns the cadence');
    assert.equal(fb.report().missRate, 0);
  } finally {
    setting.restore();
  }
});

test('respectReducedMotion: false leaves the tier to measurement', () => {
  const setting = motionSetting(true);
  try {
    const fb = new FrameBudget({ target: 60, respectReducedMotion: false });
    run(fb, 16.7, 300);
    assert.equal(fb.tier, 'full');
    assert.equal(fb.report().reducedMotion, true, 'it still reports what the user asked for');
  } finally {
    setting.restore();
  }
});
