import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDevice, classify } from '../src/device.js';
import { FrameBudget } from '../src/index.js';

test('a laptop starts at full', () => {
  const d = readDevice({ hardwareConcurrency: 8, deviceMemory: 8 });
  assert.equal(d.tier, 'full');
});

test('a two-core phone with 2GB starts at minimal', () => {
  const d = readDevice({ hardwareConcurrency: 2, deviceMemory: 2 });
  assert.equal(d.tier, 'minimal');
  assert.match(d.reason, /2 cores/);
});

test('one weak signal alone only reaches reduced', () => {
  assert.equal(readDevice({ hardwareConcurrency: 2, deviceMemory: 8 }).tier, 'reduced');
  assert.equal(readDevice({ hardwareConcurrency: 8, deviceMemory: 2 }).tier, 'reduced');
});

test('a mid-range phone is not held back', () => {
  assert.equal(readDevice({ hardwareConcurrency: 4, deviceMemory: 4 }).tier, 'full');
});

test('Data Saver counts on any machine', () => {
  const d = readDevice({
    hardwareConcurrency: 16,
    deviceMemory: 8,
    connection: { saveData: true, effectiveType: '4g' },
  });
  assert.equal(d.tier, 'minimal', 'a fast machine still gets minimal if asked');
  assert.equal(d.saveData, true);
});

test('a slow connection alone does not degrade anything', () => {
  // A fast phone on a train isn't a slow phone.
  const d = readDevice({
    hardwareConcurrency: 8,
    deviceMemory: 8,
    connection: { saveData: false, effectiveType: 'slow-2g' },
  });
  assert.equal(d.tier, 'full');
  assert.equal(d.effectiveType, 'slow-2g', 'still reported, just not acted on');
});

test('a browser that reports nothing gets no guess', () => {
  const d = readDevice({});
  assert.equal(d.tier, 'full');
  assert.equal(d.cores, null);
  assert.equal(d.memory, null);
});

test('a navigator that throws on access does not take the page down', () => {
  const hostile = {
    get hardwareConcurrency() { throw new Error('no'); },
    get deviceMemory() { throw new Error('no'); },
  };
  const d = readDevice(hostile);
  assert.equal(d.tier, 'full');
});

test('nonsense values are ignored', () => {
  assert.equal(readDevice({ hardwareConcurrency: 0, deviceMemory: -1 }).tier, 'full');
  assert.equal(readDevice({ hardwareConcurrency: NaN, deviceMemory: 'lots' }).tier, 'full');
});

test('FrameBudget starts in the tier the device suggests', () => {
  const fb = new FrameBudget({ navigator: { hardwareConcurrency: 2, deviceMemory: 2 } });
  assert.equal(fb.tier, 'minimal');
  assert.equal(fb.report().startedAt, 'minimal');
});

test('a page that starts lower is told so, once, before its first frame', () => {
  const changes = [];
  const fb = new FrameBudget({ navigator: { hardwareConcurrency: 2, deviceMemory: 2 }, onTierChange: (tier) => changes.push(tier) });
  assert.deepEqual(changes, [], 'not from inside the constructor');
  fb.frame(0);
  fb.stop();
  fb.frame(16);
  assert.deepEqual(changes, ['minimal']);
});

test('adaptToDevice: false starts at full, and still says what it would have done', () => {
  const fb = new FrameBudget({
    navigator: { hardwareConcurrency: 2, deviceMemory: 2 },
    adaptToDevice: false,
  });
  assert.equal(fb.tier, 'full');
  assert.equal(fb.report().startedAt, 'minimal');
});

test('a device it guessed wrong about climbs back to full', () => {
  const fb = new FrameBudget({ navigator: { hardwareConcurrency: 2, deviceMemory: 2 } });
  assert.equal(fb.tier, 'minimal');
  let t = 0;
  for (let i = 0; i < 1200; i++) {
    t += 16.6;
    fb.frame(t);
  }
  assert.equal(fb.tier, 'full', 'measurement overrides the guess');
});

test('a runtime with no document gets no guess applied', () => {
  // Node has a navigator with the cores of the machine, and CI machines are small.
  assert.equal(typeof document, 'undefined');
  const fb = new FrameBudget();
  assert.equal(fb.tier, 'full');
});
