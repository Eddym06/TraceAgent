import { formatPrice } from './lib/format.js';

/**
 * Returns the body of a payment receipt email.
 * @param {string} customer
 * @param {number} cents amount paid
 * @returns {string}
 */
export function receiptEmail(customer, cents) {
  return `Hi ${customer}, your payment of ${formatPrice(cents)} was received.`;
}
