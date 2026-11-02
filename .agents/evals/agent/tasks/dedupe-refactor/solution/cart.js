import { formatPrice } from './lib/format.js';

/**
 * Returns a one-line summary of a cart: the total of price times quantity over all items.
 * @param {{priceCents: number, qty: number}[]} items
 * @returns {string}
 */
export function cartSummary(items) {
  const total = items.reduce((sum, item) => sum + item.priceCents * item.qty, 0);
  return `Cart total: ${formatPrice(total)}`;
}
