/** @typedef {'full'|'reduced'|'minimal'} Tier */

/** Best to worst. @type {Tier[]} */
export const TIERS = ['full', 'reduced', 'minimal'];

/**
 * Decides when to turn the quality down and when to try again.
 *
 * With a single threshold it would swing for ever: less to draw, good frames,
 * more to draw, bad frames. So it goes down on 20% of dropped frames and up on
 * 2%, waits before either, and waits longer for a tier that has failed before.
 */
export class TierController {
  /**
   * @param {object} [opts]
   * @param {number} [opts.budgetMs] a frame longer than this was dropped
   * @param {number} [opts.downMissRate] go down above this share of dropped frames
   * @param {number} [opts.upMissRate] go up below this one
   * @param {number} [opts.dwellDownMs] for how long it has to be bad
   * @param {number} [opts.dwellUpMs] for how long it has to be good
   * @param {Tier} [opts.start]
   */
  constructor(opts = {}) {
    this.budgetMs = opts.budgetMs ?? 1000 / 60;
    this.downMissRate = opts.downMissRate ?? 0.2;
    this.upMissRate = opts.upMissRate ?? 0.02;
    this.dwellDownMs = opts.dwellDownMs ?? 600;
    this.dwellUpMs = opts.dwellUpMs ?? 4000;

    if (!Number.isFinite(this.budgetMs) || this.budgetMs <= 0) {
      throw new RangeError('TierController: budgetMs must be a finite number > 0');
    }
    if (![this.downMissRate, this.upMissRate].every((n) => n >= 0 && n <= 1)) {
      throw new RangeError('TierController: miss rates must be between 0 and 1');
    }
    if (![this.dwellDownMs, this.dwellUpMs].every((n) => Number.isFinite(n) && n >= 0)) {
      throw new RangeError('TierController: dwell times must be finite numbers >= 0');
    }
    if (this.upMissRate >= this.downMissRate) {
      throw new RangeError('TierController: upMissRate must be < downMissRate, or it never settles');
    }

    this.tier = checked(opts.start ?? 'full');
    /** Since when things have been this good or this bad. Zero is a real time, so "not yet" is null. @type {number|null} */
    this._since = null;
    /** @type {'down'|'up'|null} */
    this._heading = null;
    /** How often each tier has failed. @type {Map<Tier, number>} */
    this._failed = new Map();
  }

  get index() {
    return TIERS.indexOf(this.tier);
  }

  /** Start waiting again. For when the tier was set from outside. */
  forget() {
    this._heading = null;
    this._since = null;
  }

  /**
   * Back to a tier that was left for nothing: the frames were slow for a reason
   * no tier could change. It doesn't count as a failure.
   * @param {Tier} tier
   */
  restore(tier) {
    this.tier = checked(tier);
    this._failed.set(tier, Math.max(0, (this._failed.get(tier) ?? 0) - 1));
    this.forget();
  }

  /**
   * @param {number} missRate share of dropped frames, 0..1
   * @param {number} now milliseconds
   * @returns {Tier|null} the new tier, or null if it stays
   */
  update(missRate, now) {
    if (!(missRate >= 0 && missRate <= 1)) throw new RangeError('TierController: missRate must be between 0 and 1');
    if (!Number.isFinite(now)) throw new RangeError('TierController: now must be finite');

    /** @type {'down'|'up'|null} */
    let heading = null;
    if (missRate > this.downMissRate && this.index < TIERS.length - 1) heading = 'down';
    else if (missRate < this.upMissRate && this.index > 0) heading = 'up';

    // Good times don't count towards going down, nor bad ones towards going up.
    if (heading !== this._heading) {
      this._heading = heading;
      this._since = heading && now;
      return null;
    }
    if (heading === null || this._since === null) return null;

    const next = TIERS[this.index + (heading === 'down' ? 1 : -1)];
    const wait = heading === 'down' ? this.dwellDownMs : this.dwellUpMs * (1 + (this._failed.get(next) ?? 0));
    if (now - this._since < wait) return null;
    if (heading === 'down') this._failed.set(this.tier, (this._failed.get(this.tier) ?? 0) + 1);
    this._since = now;
    this.tier = next;
    return next;
  }
}

/** @param {Tier} tier */
function checked(tier) {
  if (!TIERS.includes(tier)) throw new RangeError(`TierController: tier must be one of ${TIERS.join(', ')}`);
  return tier;
}
