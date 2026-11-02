import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport } from '../report.js';

test('buildReport prints exact totals, customers and tags for a small sample', () => {
  const records = [
    { id: '1', customer: ' Acme ', amount: '10.5', tags: ['Urgent'] },
    { id: '2', customer: 'Globex', amount: 4, tags: ['urgent', 'Repeat'] },
    { id: '3', customer: 'Acme', amount: '2' },
  ];
  const expected = [
    'Total: 16.50',
    'Customers: 2',
    '  Acme: 12.50',
    '  Globex: 4.00',
    'Tags: repeat, urgent',
  ].join('\n');
  assert.equal(buildReport(records), expected);
});
