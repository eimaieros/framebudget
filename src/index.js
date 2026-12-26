import { Clock } from './clock.js';
import { readDevice } from './device.js';
import { LongAnimationFrames } from './longframes.js';
import { LongTasks } from './longtasks.js';
import { Sampler } from './sampler.js';
import { TierController, TIERS } from './tiers.js';
import { Work } from './work.js';

export { Clock } from './clock.js';
export { readDevice, classify } from './device.js';
export { Hud } from './hud.js';
export { LongAnimationFrames } from './longframes.js';
export { LongTasks } from './longtasks.js';
export { Sampler } from './sampler.js';
export { watchLayoutThrash } from './thrash.js';
export { TierController, TIERS } from './tiers.js';
export { Work } from './work.js';

/** @typedef {import('./tiers.js').Tier} Tier */

/** No display is slower than 24 Hz on purpose. Below that it is the page. */
const MAX_CADENCE_MS = 1000 / 24;
/**
 * A frame that takes this many times what it has was dropped. Not one and a half,
 * because that is where real displays are: three frames of a 120 Hz screen for
 * one of 60, or 60 Hz where the target is 90. On the line itself, chance decides.
 */
const LATE = 1.48;
/** Two intervals this close are the same. */
const SAME_CADENCE = 0.1;
/** Some browsers round the time of a frame to a millisecond. Looking for a slow display starts this far under the line. */
const ROUNDING = 0.9;
/** After a dropped frame, this many are timed to find out why. */
const TIMED_FRAMES = 30;

/**
 * @typedef {object} Report
 * @property {number} fps from the median frame
 * @property {number} medianMs
 * @property {number} p95Ms the bad frames, the ones people notice
 * @property {number} missRate share of dropped frames, 0..1
 * @property {'cpu'|'gpu'|null} cause what most of the dropped frames waited for:
 *   the main thread, or everything after it. Null when nothing was dropped.
 * @property {number} workMs what the median frame needs from the main thread, 0 when none was timed
 * @property {number} cadenceMs how often the display shows a frame: 1000 / target,
 *   unless it turned out to be slower
 * @property {number} samples frames measured
 * @property {number} discarded gaps left out because the page was paused
 * @property {Tier} tier
 * @property {Tier} startedAt where the device's own numbers suggested starting
 * @property {boolean} reducedMotion
 * @property {number} longTasks tasks over 50 ms since start; this and the rest in Chromium only
 * @property {number} longestTaskMs
 * @property {number} longFrames frames over 50 ms since start
 * @property {number} longestFrameMs
 * @property {number} blockingDurationMs
 * @property {number} longestBlockingDurationMs
 * @property {number} forcedStyleAndLayoutMs layout the scripts forced in long frames
 * @property {{ url: string, name: string, ms: number }|null} slowestScript
 *   the one that took the most time in long frames
 */

export class FrameBudget {
  /**
   * @param {object} [opts]
   * @param {number} [opts.target] frames per second to aim for, 60 if left out
   * @param {(tier: Tier, report: Report) => void} [opts.onTierChange]
   *   with the report on the frames that caused it. Also called once at the
   *   start, if that isn't at full.
   * @param {(report: Report) => void} [opts.onReport]
   * @param {number} [opts.reportEveryMs] 1000 if left out
   * @param {boolean} [opts.respectReducedMotion] stay at minimal while the
   *   visitor asks for less motion; true if left out
   * @param {boolean} [opts.adaptToDevice] start lower on a clearly small
   *   device; true if left out
   * @param {boolean} [opts.followCadence] notice a display that is slower than
   *   the target, and measure against that; true if left out
   * @param {boolean} [opts.timeEveryFrame] time the main thread on every
   *   frame, for a graph; normally that only happens while frames are dropped
   * @param {number} [opts.window] frames to judge by, 120 if left out
   * @param {any} [opts.navigator] for tests
   */
  constructor(opts = {}) {
    const target = opts.target ?? 60;
    if (!Number.isFinite(target) || target <= 0) {
      throw new RangeError('FrameBudget: target must be a finite number > 0');
    }
    this.budgetMs = 1000 / target;
    // Not the budget itself: a perfect 60 Hz screen delivers a frame every
    // 16.7 ms, and that is over 16.667.
    this.dropMs = this.budgetMs * LATE;
    this.cadenceMs = this.budgetMs;

    this.clock = new Clock();
    this.sampler = new Sampler(opts.window ?? 120);
    this.work = new Work();
    this.timeEveryFrame = opts.timeEveryFrame ?? false;
    this._timed = 0;
    this.longTasks = new LongTasks();
    this.longFrames = new LongAnimationFrames();
    this.controller = new TierController({ budgetMs: this.dropMs });
    /** The last frame measured, for a graph. @type {{ ms: number, workMs: number|null }|null} */
    this.last = null;

    this._onTierChange = opts.onTierChange;
    this._onReport = opts.onReport;
    this._reportEvery = opts.reportEveryMs ?? 1000;
    if (!Number.isFinite(this._reportEvery) || this._reportEvery <= 0) {
      throw new RangeError('FrameBudget: reportEveryMs must be a finite number > 0');
    }
    this._reportedAt = 0;
    this._raf = 0;
    this._running = false;
    this._observing = false;
    this._told = false;
    this._followCadence = opts.followCadence ?? true;
    /**
     * Every frame is slow, so the tiers are going down to see if that helps.
     * @type {{ from: Tier, p10: number, looked: boolean }|null}
     */
    this._probe = null;
    /** @type {number|null} */
    this._cadenceCheckedAt = null;

    this.device = readDevice(opts.navigator);
    // Node has a navigator too, with the cores of a small CI machine.
    const real = typeof document !== 'undefined' || opts.navigator;
    if ((opts.adaptToDevice ?? true) && real) this.controller.tier = this.device.tier;

    this._respectReducedMotion = opts.respectReducedMotion ?? true;
    this.reducedMotion = motionQuery()?.matches === true;
    if (this._holdingForMotion) this.controller.tier = 'minimal';
    /** @type {MediaQueryList|null} */
    this._motion = null;
    this._onMotion = (/** @type {{ matches?: boolean }} */ e) => this._setReducedMotion(e?.matches === true);
  }

  /** @returns {Tier} */
  get tier() {
    return this.controller.tier;
  }

  /** @returns {Report} */
  report() {
    const { sampler, longTasks, longFrames } = this;
    return {
      fps: sampler.fps,
      medianMs: sampler.median,
      p95Ms: sampler.p95,
      missRate: sampler.missRate(this.dropMs),
      cause: sampler.cause(this.dropMs, this.cadenceMs),
      workMs: sampler.work,
      cadenceMs: this.cadenceMs,
      samples: sampler.count,
      discarded: this.clock.discarded,
      tier: this.controller.tier,
      startedAt: this.device.tier,
      reducedMotion: this.reducedMotion,
      longTasks: longTasks.count,
      longestTaskMs: longTasks.longestMs,
      longFrames: longFrames.count,
      longestFrameMs: longFrames.longestMs,
      blockingDurationMs: longFrames.blockingMs,
      longestBlockingDurationMs: longFrames.longestBlockingMs,
      forcedStyleAndLayoutMs: longFrames.forcedStyleAndLayoutMs,
      slowestScript: longFrames.slowestScript,
    };
  }

  /** Measures with a loop of its own. */
  start() {
    // Without requestAnimationFrame there is nothing to measure.
    if (this._running || typeof globalThis.requestAnimationFrame !== 'function') return this;
    this._running = true;
    this.clock.reset();
    this._observe();
    const loop = (/** @type {number} */ t) => {
      if (!this._running) return;
      this.frame(t);
      this._raf = globalThis.requestAnimationFrame(loop);
    };
    this._raf = globalThis.requestAnimationFrame(loop);
    return this;
  }

  /**
   * One frame of a loop you already have, from GSAP or Three.js for example.
   * @param {number} [t] milliseconds
   */
  frame(t) {
    this._observe();
    const delta = this.clock.tick(t);
    this._timed = delta !== null && delta > this.dropMs ? TIMED_FRAMES : this._timed - 1;
    const work = this.work.frame(this.timeEveryFrame || this._timed > 0);
    this.last = delta === null ? null : { ms: delta, workMs: work };
    if (delta !== null) this.sampler.push(delta, work);

    const now = t ?? globalThis.performance?.now?.() ?? Date.now();
    if (this.sampler.ready && this._followCadence) this._watchCadence(now);
    if (this.sampler.ready && !this._holdingForMotion) {
      const before = this.controller.tier;
      const after = this.controller.update(this.sampler.missRate(this.dropMs), now);
      if (after) this._changed(before, after);
    }
    if (this._onReport && now - this._reportedAt >= this._reportEvery) {
      this._reportedAt = now;
      this._onReport(this.report());
    }
  }

  stop() {
    this._running = false;
    if (this._raf) globalThis.cancelAnimationFrame?.(this._raf);
    this._raf = 0;
    this.work.stop();
    this.longTasks.stop();
    this.longFrames.stop();
    this._motion?.removeEventListener('change', this._onMotion);
    this._motion = null;
    this._observing = false;
    return this;
  }

  get _holdingForMotion() {
    return this.reducedMotion && this._respectReducedMotion;
  }

  _observe() {
    if (this._observing) return;
    this._observing = true;
    this.longTasks.start();
    this.longFrames.start();
    this._motion = motionQuery();
    this._motion?.addEventListener?.('change', this._onMotion);
    // Whoever sets the quality in onTierChange has to hear about this too, or
    // the weakest devices would be the ones left at full.
    if (!this._told && this.controller.tier !== 'full') this._onTierChange?.(this.controller.tier, this.report());
    this._told = true;
  }

  /** @param {Tier} before @param {Tier} after */
  _changed(before, after) {
    if (TIERS.indexOf(after) < TIERS.indexOf(before)) {
      this._probe = null;
    } else if (this._followCadence && !this._probe) {
      const p10 = this.sampler.percentile(0.1);
      if (p10 > this.dropMs * ROUNDING && p10 <= MAX_CADENCE_MS) this._probe = { from: before, p10, looked: false };
    }
    if (this._probe) this._probe.looked = false;
    this._announce(after);
  }

  /**
   * Reports the frames that led here, and forgets them: the next tier is judged
   * on its own.
   * @param {Tier} tier
   */
  _announce(tier) {
    const report = this._onTierChange && this.report();
    this.sampler.clear();
    this.controller.forget();
    if (report) this._onTierChange?.(tier, report);
  }

  /**
   * Tells a slow display from a slow page. A phone saving battery shows a frame
   * every 33 ms, and so does a page that needs 20 ms per frame and misses every
   * other one. The numbers are the same, and only the second should be turned
   * down. So the tiers go down as usual, and then: if the frames got faster it
   * was the page. If they are the same at the lowest tier, it was the display.
   * Its interval becomes the measure, and the first tier comes back.
   *
   * @param {number} now
   */
  _watchCadence(now) {
    const p10 = this.sampler.percentile(0.1);
    const slow = p10 > this.dropMs * ROUNDING;
    const atBottom = this.controller.index === TIERS.length - 1;
    const probe = this._probe;
    if (probe) {
      if (probe.looked) return;
      probe.looked = true;
      const same = slow && Math.abs(p10 - probe.p10) <= probe.p10 * SAME_CADENCE;
      if (!same) this._probe = null;
      if (!same || !atBottom) return;
      this._probe = null;
      this._setCadence(p10);
      if (!this._holdingForMotion && this.controller.tier !== probe.from) {
        this.controller.restore(probe.from);
        this._announce(probe.from);
      }
      return;
    }

    if (this._cadenceCheckedAt !== null && now - this._cadenceCheckedAt < 1000) return;
    this._cadenceCheckedAt = now;
    if (this.cadenceMs > this.budgetMs && p10 < this.cadenceMs * 0.75) {
      // The display is fast again.
      this._setCadence(this.budgetMs);
    } else if (atBottom && slow && p10 <= MAX_CADENCE_MS) {
      // Nothing left to turn down, so nothing to try. This is as fast as it gets.
      this._setCadence(p10);
    }
  }

  /** @param {number} ms */
  _setCadence(ms) {
    if (Math.abs(ms - this.cadenceMs) < 1) return;
    this.cadenceMs = ms;
    this.dropMs = ms * LATE;
    this.controller.budgetMs = this.dropMs;
  }

  /** @param {boolean} on */
  _setReducedMotion(on) {
    if (on === this.reducedMotion) return;
    this.reducedMotion = on;
    if (!this._respectReducedMotion) return;
    // An experiment that ends by raising the tier must not overrule the visitor.
    this._probe = null;
    this.controller.forget();
    if (!on || this.controller.tier === 'minimal') return;
    this.controller.tier = 'minimal';
    this._onTierChange?.('minimal', this.report());
  }
}

/** @returns {MediaQueryList|null} */
function motionQuery() {
  try {
    return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  } catch {
    return null;
  }
}
