import { aggregate } from './aggregate.js';

/**
 * Builds the plain-text report printed by app.js.
 * @param {object[]} records raw records
 * @returns {string}
 */
export function buildReport(records) {
  const { total, customers, tags } = aggregate(records);
  const names = Object.keys(customers).sort();
  const lines = [
    `Total: ${total.toFixed(2)}`,
    `Customers: ${names.length}`,
    ...names.map((name) => `  ${name}: ${customers[name].toFixed(2)}`),
    `Tags: ${tags.length > 0 ? tags.join(', ') : '(none)'}`,
  ];
  return lines.join('\n');
}
