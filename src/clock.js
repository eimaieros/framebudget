/** A single gap longer than this isn't a slow frame. The page was paused. */
export const PAUSE_MS = 250;

/**
 * The time between frames, without the time nobody was looking. Browsers stop
 * `requestAnimationFrame` in hidden tabs, so the first frame after one arrives
 * with a gap of seconds that says nothing about the page.
 */
export class Clock {
  /**
   * @param {object} [opts]
   * @param {() => number} [opts.now]
   * @param {() => boolean} [opts.hidden]
   */
  constructor(opts = {}) {
    this._now = opts.now ?? (() => globalThis.performance?.now?.() ?? Date.now());
    this._hidden = opts.hidden ?? (() => globalThis.document?.hidden === true);
    /** @type {number|null} */
    this._last = null;
    this._paused = false;
    /** Gaps left out because they were pauses. */
    this.discarded = 0;
  }

  reset() {
    this._last = null;
    this._paused = false;
  }

  /**
   * Milliseconds since the last frame, or null when that can't be trusted: the
   * first frame, a hidden tab, a pause, or a clock that went backwards.
   * @param {number} [t]
   * @returns {number|null}
   */
  tick(t) {
    const now = t ?? this._now();
    if (!Number.isFinite(now)) return null;
    if (this._hidden()) {
      this.reset();
      return null;
    }
    const last = this._last;
    this._last = now;
    if (last === null || now <= last) return null;
    // Two such gaps in a row are no pause. That is a page at three frames a
    // second, and it needs help the most.
    const long = now - last > PAUSE_MS;
    const pause = long && !this._paused;
    this._paused = long;
    if (pause) {
      this.discarded++;
      return null;
    }
    return now - last;
  }
}
