import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cartSummary } from '../cart.js';
import { invoiceLine } from '../invoice.js';
import { receiptEmail } from '../email.js';
import { reportRow } from '../report.js';

test('cartSummary totals price times quantity', () => {
  assert.equal(
    cartSummary([{ priceCents: 1250, qty: 2 }, { priceCents: 5, qty: 1 }]),
    'Cart total: $25.05',
  );
});

test('invoiceLine formats whole and sub-dollar amounts', () => {
  assert.equal(invoiceLine('Setup', 500), 'Setup: $5.00');
  assert.equal(invoiceLine('Tip', 5), 'Tip: $0.05');
});

test('receiptEmail includes the formatted amount', () => {
  assert.equal(
    receiptEmail('Ana', 12345),
    'Hi Ana, your payment of $123.45 was received.',
  );
});

test('reportRow separates the label and the amount', () => {
  assert.equal(reportRow('Sales', 99), 'Sales | $0.99');
});
