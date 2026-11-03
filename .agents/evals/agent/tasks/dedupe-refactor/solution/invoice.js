import { formatPrice } from './lib/format.js';

/**
 * Returns an invoice line: the description, a colon, and the amount.
 * @param {string} description
 * @param {number} cents
 * @returns {string}
 */
export function invoiceLine(description, cents) {
  return `${description}: ${formatPrice(cents)}`;
}
