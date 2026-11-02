import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mean } from '../index.js';

test('mean returns the arithmetic mean of the values', () => {
  assert.equal(mean([1, 2, 3, 4]), 2.5);
  assert.equal(mean([10]), 10);
});
