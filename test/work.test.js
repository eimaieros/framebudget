import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Work } from '../src/work.js';

const g = /** @type {any} */ (globalThis);
/** What is in the page, and a way to say that it was laid out. */
let page;
beforeEach(() => {
  page = { elements: new Set(), laidOut: () => {} };
  g.document = {
    timeline: { currentTime: 0 },
    documentElement: { append: (/** @type {any} */ el) => page.elements.add(el) },
    createElement: () => {
      const el = { style: {}, setAttribute() {}, remove: () => page.elements.delete(el) };
      return el;
    },
  };
  g.ResizeObserver = class {
    constructor(/** @type {() => void} */ callback) { page.laidOut = callback; }
    observe() {}
    disconnect() {}
  };
});
afterEach(() => {
  delete g.document;
  delete g.ResizeObserver;
});

test('from the start of the frame until the page is laid out', () => {
  const work = new Work();
  assert.equal(work.frame(true), null, 'nothing was timed before');
  g.document.timeline.currentTime = performance.now() - 20;
  assert.equal(work.frame(true), null, 'that frame was never laid out');
  page.laidOut();
  const took = work.frame(true);
  assert.ok(took !== null && took >= 20 && took < 200, `${took} ms`);
});

test('it leaves the page alone when there is nothing to time', () => {
  const work = new Work();
  work.frame(false);
  assert.equal(page.elements.size, 0);
  work.frame(true);
  assert.equal(page.elements.size, 1);
  work.frame(false);
  assert.equal(page.elements.size, 0);
});

test('without a page it knows nothing', () => {
  delete g.document;
  const work = new Work();
  work.frame(true);
  assert.equal(work.frame(true), null);
});
