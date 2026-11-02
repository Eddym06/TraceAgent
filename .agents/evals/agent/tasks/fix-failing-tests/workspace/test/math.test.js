import { test } from 'node:test';
import assert from 'node:assert/strict';
import { average } from '../math.js';

test('average returns the mean of the values', () => {
  assert.equal(average([2, 4, 6]), 4);
  assert.equal(average([5]), 5);
});
