/** Scripts remembered by name. A page that makes up new ones for ever doesn't get to fill the memory. */
const MAX_SCRIPTS = 100;

/**
 * Frames of more than 50 ms, and the scripts in them, from the Long Animation
 * Frames API. Chromium only; elsewhere everything stays at zero.
 */
export class LongAnimationFrames {
  constructor() {
    /** @type {PerformanceObserver|null} */
    this._observer = null;
    this.supported = globalThis.PerformanceObserver?.supportedEntryTypes?.includes('long-animation-frame') ?? false;
    this.count = 0;
    this.totalMs = 0;
    this.longestMs = 0;
    this.blockingMs = 0;
    this.longestBlockingMs = 0;
    this.forcedStyleAndLayoutMs = 0;
    /** @type {Map<string, { url: string, name: string, ms: number }>} */
    this._scripts = new Map();
  }

  start() {
    if (!this.supported || this._observer) return;
    try {
      this._observer = new PerformanceObserver((list) => list.getEntries().forEach((entry) => this._record(entry)));
      // Not `buffered`: the counts are since start(), not since the page loaded.
      this._observer.observe({ type: 'long-animation-frame' });
    } catch {
      this.supported = false;
      this._observer = null;
    }
  }

  /** @param {any} entry */
  _record(entry) {
    const ms = millis(entry?.duration);
    if (ms === null) return;
    const blocking = millis(entry.blockingDuration) ?? 0;
    this.count++;
    this.totalMs += ms;
    this.longestMs = Math.max(this.longestMs, ms);
    this.blockingMs += blocking;
    this.longestBlockingMs = Math.max(this.longestBlockingMs, blocking);

    for (const script of Array.isArray(entry.scripts) ? entry.scripts : []) {
      this.forcedStyleAndLayoutMs += millis(script?.forcedStyleAndLayoutDuration) ?? 0;
      const url = String(script?.sourceURL ?? '');
      const name = String(script?.sourceFunctionName || script?.invoker || '');
      const key = `${url} ${name}`;
      const known = this._scripts.get(key) ?? { url, name, ms: 0 };
      known.ms += millis(script?.duration) ?? 0;
      if (this._scripts.has(key) || this._scripts.size < MAX_SCRIPTS) this._scripts.set(key, known);
    }
  }

  /** The script that took the most time in long frames. */
  get slowestScript() {
    let slowest = null;
    for (const script of this._scripts.values()) if (!slowest || script.ms > slowest.ms) slowest = script;
    return slowest && { ...slowest };
  }

  stop() {
    this._observer?.disconnect();
    this._observer = null;
  }

  reset() {
    this.count = 0;
    this.totalMs = 0;
    this.longestMs = 0;
    this.blockingMs = 0;
    this.longestBlockingMs = 0;
    this.forcedStyleAndLayoutMs = 0;
    this._scripts.clear();
  }
}

/** @param {unknown} value @returns {number|null} */
export const millis = (value) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);
