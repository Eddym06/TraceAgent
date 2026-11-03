import { normalize } from './normalize.js';

/**
 * Totals normalized records per customer and collects the distinct tags.
 * @param {object[]} records raw records accepted by normalize()
 * @returns {{total: number, customers: Record<string, number>, tags: string[]}}
 */
export function aggregate(records) {
  let total = 0;
  const customers = {};
  const tags = new Set();
  for (const raw of records) {
    const record = normalize(raw);
    total += record.amount;
    customers[record.customer] = (customers[record.customer] ?? 0) + record.amount;
    for (const tag of record.tags) {
      tags.add(tag);
    }
  }
  return { total, customers, tags: [...tags].sort() };
}
