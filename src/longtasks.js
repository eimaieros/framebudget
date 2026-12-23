import { millis } from './longframes.js';

/** Work that held the main thread for more than 50 ms. Chromium only; elsewhere it stays at zero. */
export class LongTasks {
  constructor() {
    /** @type {PerformanceObserver|null} */
    this._observer = null;
    this.supported = globalThis.PerformanceObserver?.supportedEntryTypes?.includes('longtask') ?? false;
    this.count = 0;
    this.totalMs = 0;
    this.longestMs = 0;
  }

  start() {
    if (!this.supported || this._observer) return;
    try {
      this._observer = new PerformanceObserver((list) => list.getEntries().forEach((entry) => this._record(entry)));
      // Not `buffered`: the count is since start(), not since the page loaded.
      this._observer.observe({ type: 'longtask' });
    } catch {
      this.supported = false;
      this._observer = null;
    }
  }

  /** @param {any} entry */
  _record(entry) {
    const ms = millis(entry?.duration);
    if (ms === null) return;
    this.count++;
    this.totalMs += ms;
    this.longestMs = Math.max(this.longestMs, ms);
  }

  stop() {
    this._observer?.disconnect();
    this._observer = null;
  }

  reset() {
    this.count = 0;
    this.totalMs = 0;
    this.longestMs = 0;
  }
}
