import { test } from 'node:test';
import assert from 'node:assert/strict';
import { money } from '../format.js';

test('money formats cents with two decimals', () => {
  assert.equal(money(1234), '$12.34');
  assert.equal(money(1200), '$12.00');
  assert.equal(money(5), '$0.05');
});
