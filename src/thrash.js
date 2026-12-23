/** Reading any of these makes the browser lay the page out, if something changed since. */
const READS = [
  'offsetTop', 'offsetLeft', 'offsetWidth', 'offsetHeight',
  'clientTop', 'clientLeft', 'clientWidth', 'clientHeight',
  'scrollTop', 'scrollLeft', 'scrollWidth', 'scrollHeight',
];

/**
 * Runs `fn` and counts how often it reads layout right after changing a style.
 * In a loop over ten elements that is ten layouts instead of one, and no single
 * function looks slow. For development: it replaces the browser's own getters
 * while `fn` runs.
 *
 * @param {() => void} fn
 * @param {{ warnAt?: number }} [opts] how many it takes to print a warning
 * @returns {{ reads: number, writes: number, alternations: number }}
 */
export function watchLayoutThrash(fn, { warnAt = 2 } = {}) {
  const count = { reads: 0, writes: 0, alternations: 0 };
  const Html = globalThis.HTMLElement;
  const Any = globalThis.Element;
  if (!Html || !Any) {
    fn();
    return count;
  }

  let written = false;
  const read = () => {
    count.reads++;
    if (written) count.alternations++;
    written = false;
  };
  const write = () => {
    count.writes++;
    written = true;
  };

  /** @type {(() => void)[]} */
  const undo = [];
  const wrap = (/** @type {string} */ name, /** @type {() => void} */ note) => {
    const owner = Object.getOwnPropertyDescriptor(Html.prototype, name) ? Html.prototype : Any.prototype;
    const was = Object.getOwnPropertyDescriptor(owner, name);
    const key = was?.get ? 'get' : 'value';
    const original = was?.[key];
    if (!was || typeof original !== 'function') return;
    Object.defineProperty(owner, name, {
      ...was,
      [key]: /** @this {any} */ function (/** @type {any[]} */ ...args) {
        note();
        return original.apply(this, args);
      },
    });
    undo.push(() => Object.defineProperty(owner, name, was));
  };
  for (const name of [...READS, 'getBoundingClientRect']) wrap(name, read);
  wrap('style', write);

  try {
    fn();
  } finally {
    for (const restore of undo) restore();
  }
  if (count.alternations >= warnAt) {
    globalThis.console?.warn(
      `[framebudget] layout read after a write ${count.alternations} times (${count.reads} reads, ${count.writes} writes). `
      + 'Do all the reading first, then all the writing.',
    );
  }
  return count;
}
