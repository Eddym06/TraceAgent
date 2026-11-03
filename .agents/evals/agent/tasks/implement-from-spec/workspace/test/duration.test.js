import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDuration, formatDuration } from '../duration.js';

test('parseDuration reads compact and spaced forms', () => {
  assert.equal(parseDuration('1h30m'), 5400);
  assert.equal(parseDuration('45s'), 45);
  assert.equal(parseDuration('2d'), 172800);
  assert.equal(parseDuration('1h 5m 3s'), 3903);
  assert.equal(parseDuration('  1h  '), 3600);
});

test('parseDuration rejects empty and invalid input with RangeError', () => {
  for (const bad of ['', '   ', 'abc', '1.5h', '5m1h', '10', '1x']) {
    assert.throws(() => parseDuration(bad), RangeError, `input: ${JSON.stringify(bad)}`);
  }
});

test('formatDuration prints only non-zero units in d h m s order', () => {
  assert.equal(formatDuration(5400), '1h 30m');
  assert.equal(formatDuration(45), '45s');
  assert.equal(formatDuration(0), '0s');
  assert.equal(formatDuration(172800), '2d');
  assert.equal(formatDuration(3903), '1h 5m 3s');
});

test('formatDuration rejects negative and non-integer input with RangeError', () => {
  assert.throws(() => formatDuration(-1), RangeError);
  assert.throws(() => formatDuration(1.5), RangeError);
});

test('parseDuration and formatDuration round-trip', () => {
  assert.equal(formatDuration(parseDuration('2d 3h')), '2d 3h');
});
