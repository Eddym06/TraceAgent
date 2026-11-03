import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shippingCharge } from '../shipping.js';

test('shippingCharge taxes the flat rate and then applies the credit', () => {
  assert.equal(shippingCharge({ subtotalCents: 1000, taxPercent: 10, shippingCreditCents: 100 }), 450);
});

test('shippingCharge is free at or above the threshold', () => {
  assert.equal(shippingCharge({ subtotalCents: 6000, taxPercent: 10, shippingCreditCents: 0 }), 0);
});

test('shippingCharge never goes below zero', () => {
  assert.equal(shippingCharge({ subtotalCents: 1000, taxPercent: 0, shippingCreditCents: 900 }), 0);
});
