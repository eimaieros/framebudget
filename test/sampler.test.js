import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sampler } from '../src/sampler.js';

test('p95 sees a tail that the median does not', () => {
  const s = new Sampler(100);
  for (let i = 0; i < 90; i++) s.push(16);
  for (let i = 0; i < 10; i++) s.push(120);
  assert.equal(s.median, 16);
  assert.equal(s.p95, 120);
  assert.equal(s.percentile(1), 120);
});

test('what the dropped frames waited for', () => {
  const s = new Sampler(100);
  assert.equal(s.cause(25, 16.7), null, 'nothing measured');
  for (let i = 0; i < 20; i++) s.push(16.7, 16);
  assert.equal(s.cause(25, 16.7), null, 'nothing dropped, however busy');
  for (let i = 0; i < 10; i++) s.push(33.3, 21);
  assert.equal(s.cause(25, 16.7), 'cpu', '21 ms of work do not fit in 16.7');
  for (let i = 0; i < 11; i++) s.push(33.3, 4);
  assert.equal(s.cause(25, 16.7), 'gpu', 'most were ready after 4 ms, and still late');
  assert.equal(s.work, 16);
});

test('frames with no main thread time are left out of the cause', () => {
  const s = new Sampler(8);
  for (let i = 0; i < 8; i++) s.push(40);
  assert.equal(s.cause(25, 16.7), null);
  assert.equal(s.work, 0);
});

test('old frames fall out of the window', () => {
  const s = new Sampler(10);
  for (let i = 0; i < 10; i++) s.push(100);
  assert.equal(s.median, 100);
  for (let i = 0; i < 10; i++) s.push(16);
  assert.equal(s.median, 16);
  assert.equal(s.count, 10);
});

test('missRate counts what crosses the threshold', () => {
  const s = new Sampler(10);
  for (let i = 0; i < 5; i++) s.push(10);
  for (let i = 0; i < 5; i++) s.push(30);
  assert.equal(s.missRate(25), 0.5);
  assert.equal(s.missRate(100), 0);
});

test('with no samples it does not invent numbers', () => {
  const s = new Sampler(16);
  assert.equal(s.median, 0);
  assert.equal(s.fps, 0);
  assert.equal(s.missRate(16), 0);
  assert.equal(s.ready, false);
});

test('an absurd window is rejected', () => {
  assert.throws(() => new Sampler(2), RangeError);
  assert.throws(() => new Sampler(1.5), RangeError);
});

test('invalid samples and queries are rejected before they poison statistics', () => {
  const s = new Sampler(8);
  for (const delta of [0, -1, Number.NaN, Infinity]) {
    assert.throws(() => s.push(delta), RangeError);
  }
  assert.equal(s.count, 0);
  assert.throws(() => s.percentile(1.1), RangeError);
  assert.throws(() => s.missRate(0), RangeError);
});
