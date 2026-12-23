/** @typedef {import('./index.js').FrameBudget} FrameBudget */

const CSS = `position:fixed;right:12px;bottom:12px;z-index:2147483647;pointer-events:none;white-space:pre;
font:11px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;color:#e8e8ea;background:rgba(10,10,12,.88);
border:1px solid rgba(255,255,255,.12);border-left-width:2px;border-radius:8px;padding:9px 11px;min-width:172px`;

const COLOUR = { full: '#4ad08a', reduced: '#ffb020', minimal: '#ff3d1f' };

/**
 * A small panel for development. It never reads layout and writes a few times a
 * second at most, so it doesn't change what it measures.
 */
export class Hud {
  /**
   * @param {FrameBudget} fb
   * @param {{ hz?: number }} [opts] how many times a second it may write
   */
  constructor(fb, { hz = 4 } = {}) {
    if (!Number.isFinite(hz) || hz <= 0) throw new RangeError('Hud: hz must be a finite number > 0');
    this.fb = fb;
    this.interval = 1000 / hz;
    /** @type {HTMLElement|null} */
    this._el = null;
    /** @type {ReturnType<typeof setInterval>|undefined} */
    this._timer = undefined;
    this._text = '';
  }

  mount() {
    if (this._el || !globalThis.document?.body) return this;
    this.fb.timeEveryFrame = true;
    this._el = document.createElement('div');
    this._el.setAttribute('aria-hidden', 'true');
    this._el.style.cssText = CSS;
    document.body.appendChild(this._el);
    this._timer = setInterval(() => this._paint(), this.interval);
    return this;
  }

  _paint() {
    const r = this.fb.report();
    const ms = (/** @type {number} */ n) => `${n.toFixed(1).padStart(5)} ms`;
    const text = [
      `${r.fps.toFixed(0).padStart(3)} fps   ${r.tier}`,
      `p50     ${ms(r.medianMs)}`,
      `p95     ${ms(r.p95Ms)}`,
      `main    ${ms(r.workMs)}`,
      `dropped ${(r.missRate * 100).toFixed(0).padStart(5)} %${r.cause ? `  ${r.cause}` : ''}`,
    ].join('\n');
    if (!this._el || text === this._text) return;
    this._text = text;
    this._el.textContent = text;
    this._el.style.borderLeftColor = COLOUR[r.tier];
  }

  unmount() {
    clearInterval(this._timer);
    this._el?.remove();
    this._el = null;
    this._text = '';
    return this;
  }
}
