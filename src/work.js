/**
 * How long the main thread needs for a frame: from its start until the scripts
 * have run and the page is laid out. Painting and the GPU come after that, and
 * Chrome keeps the main thread waiting for them, so timing the whole frame
 * would blame the scripts for a slow shader.
 *
 * A ResizeObserver is told about new sizes at exactly that point. So a hidden
 * element gets a new size on every frame that is timed.
 */
export class Work {
  constructor() {
    /** @type {HTMLElement|null} */
    this._probe = null;
    /** @type {ResizeObserver|null} */
    this._observer = null;
    this._wide = false;
    /** When the frame being timed began, or null. @type {number|null} */
    this._began = null;
    /** @type {number|null} */
    this._took = null;
  }

  /**
   * Call once per frame. Returns what the frame before this one needed, in
   * milliseconds, or null if it wasn't timed.
   * @param {boolean} timed time this one?
   * @returns {number|null}
   */
  frame(timed) {
    const took = this._took;
    this._took = this._began = null;
    if (!timed) this.stop();
    else if (this._probe || this._add()) {
      this._began = Number(document.timeline?.currentTime ?? performance.now());
      this._wide = !this._wide;
      /** @type {HTMLElement} */ (this._probe).style.width = this._wide ? '2px' : '1px';
    }
    return took;
  }

  _add() {
    if (typeof document === 'undefined' || typeof ResizeObserver !== 'function') return false;
    this._probe = document.createElement('div');
    this._probe.setAttribute('aria-hidden', 'true');
    this._probe.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:1px;height:1px;contain:strict;visibility:hidden;pointer-events:none';
    document.documentElement.append(this._probe);
    this._observer = new ResizeObserver(() => {
      if (this._began !== null) this._took = performance.now() - this._began;
      this._began = null;
    });
    this._observer.observe(this._probe);
    return true;
  }

  stop() {
    this._observer?.disconnect();
    this._probe?.remove();
    this._observer = this._probe = null;
    this._took = this._began = null;
  }
}
