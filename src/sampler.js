/**
 * The last frames, and what they say. Percentiles and not the mean: 59 frames
 * at 16 ms and one at 200 ms average 19 ms, and what people notice is the 200.
 */
export class Sampler {
  /** @param {number} [size] frames kept; 120 is about two seconds at 60 fps */
  constructor(size = 120) {
    if (!Number.isInteger(size) || size < 8) {
      throw new RangeError('Sampler: size must be an integer >= 8');
    }
    this.size = size;
    this._times = new Float64Array(size);
    /** What the main thread needed for the same frames. NaN where it wasn't timed. */
    this._work = new Float64Array(size);
    this._sorted = new Float64Array(size);
    this._next = 0;
    this._count = 0;
  }

  /**
   * @param {number} delta milliseconds the frame took
   * @param {number|null} [work] milliseconds of it the main thread needed
   */
  push(delta, work = null) {
    if (!Number.isFinite(delta) || delta <= 0) {
      throw new RangeError('Sampler: delta must be a finite number > 0');
    }
    this._times[this._next] = delta;
    this._work[this._next] = work ?? NaN;
    this._next = (this._next + 1) % this.size;
    if (this._count < this.size) this._count++;
  }

  clear() {
    this._next = 0;
    this._count = 0;
  }

  get count() {
    return this._count;
  }

  /** Enough to judge by: thirty frames, or a second of slow ones. */
  get ready() {
    if (this._count >= Math.min(30, this.size)) return true;
    if (this._count < 8) return false;
    let total = 0;
    for (let i = 0; i < this._count; i++) total += this._times[i];
    return total >= 1000;
  }

  /** @param {number} p 0..1 @returns {number} milliseconds, 0 with no frames */
  percentile(p) {
    if (!Number.isFinite(p) || p < 0 || p > 1) {
      throw new RangeError('Sampler: percentile must be between 0 and 1');
    }
    return this._percentile(this._times, p);
  }

  /** @param {Float64Array} from @param {number} p */
  _percentile(from, p) {
    let n = 0;
    for (let i = 0; i < this._count; i++) if (!Number.isNaN(from[i])) this._sorted[n++] = from[i];
    if (n === 0) return 0;
    const sorted = this._sorted.subarray(0, n).sort();
    return sorted[Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1))];
  }

  get median() {
    return this.percentile(0.5);
  }

  get p95() {
    return this.percentile(0.95);
  }

  /** From the median frame. */
  get fps() {
    const median = this.median;
    return median > 0 ? 1000 / median : 0;
  }

  /** What the main thread needed, in the median of the frames that were timed. */
  get work() {
    return this._percentile(this._work, 0.5);
  }

  /** The share of frames longer than this, 0..1. @param {number} thresholdMs */
  missRate(thresholdMs) {
    if (!Number.isFinite(thresholdMs) || thresholdMs <= 0) {
      throw new RangeError('Sampler: threshold must be a finite number > 0');
    }
    let missed = 0;
    for (let i = 0; i < this._count; i++) if (this._times[i] > thresholdMs) missed++;
    return this._count ? missed / this._count : 0;
  }

  /**
   * What most of the dropped frames were waiting for. 'cpu' if the main thread
   * alone needed longer than a frame has, 'gpu' if it was done in time and the
   * frame came late anyway.
   * @param {number} thresholdMs a frame longer than this was dropped
   * @param {number} frameMs what a frame has
   * @returns {'cpu'|'gpu'|null} null if nothing was dropped, or nothing is known
   */
  cause(thresholdMs, frameMs) {
    let cpu = 0;
    let gpu = 0;
    for (let i = 0; i < this._count; i++) {
      if (this._times[i] <= thresholdMs || Number.isNaN(this._work[i])) continue;
      if (this._work[i] > Math.max(frameMs * 0.9, this._times[i] / 2)) cpu++;
      else gpu++;
    }
    if (cpu + gpu === 0) return null;
    return cpu >= gpu ? 'cpu' : 'gpu';
  }
}
