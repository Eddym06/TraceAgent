import { test } from 'node:test';
import assert from 'node:assert/strict';
import { total } from '../invoice.js';

test('total subtracts the discount before tax is added', () => {
  assert.equal(total({ subtotalCents: 10000, discountCents: 1000, taxPercent: 10 }), 9900);
});

test('total without a discount adds tax to the subtotal', () => {
  assert.equal(total({ subtotalCents: 5000, discountCents: 0, taxPercent: 20 }), 6000);
});
