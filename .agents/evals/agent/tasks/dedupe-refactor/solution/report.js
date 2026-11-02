import { formatPrice } from './lib/format.js';

/**
 * Returns one row of a text report: the label, a separator, and the amount.
 * @param {string} label
 * @param {number} cents
 * @returns {string}
 */
export function reportRow(label, cents) {
  return `${label} | ${formatPrice(cents)}`;
}
