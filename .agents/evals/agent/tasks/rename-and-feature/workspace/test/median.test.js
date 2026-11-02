import { test } from 'node:test';
import assert from 'node:assert/strict';
import { median } from '../index.js';

test('median returns the middle value of an odd-length list', () => {
  assert.equal(median([1, 5, 9]), 5);
});

test('median takes the mean of the two middle values of an even-length list', () => {
  assert.equal(median([1, 2, 3, 4]), 2.5);
});
