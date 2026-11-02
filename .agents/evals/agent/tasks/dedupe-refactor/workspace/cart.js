/**
 * Returns a one-line summary of a cart: the total of price times quantity over all items.
 * @param {{priceCents: number, qty: number}[]} items
 * @returns {string}
 */
export function cartSummary(items) {
  const total = items.reduce((sum, item) => sum + item.priceCents * item.qty, 0);
  return `Cart total: ${formatPrice(total)}`;
}

/**
 * Formats an integer number of cents as a dollar string, e.g. 1250 -> "$12.50".
 * @param {number} cents
 * @returns {string}
 */
function formatPrice(cents) {
  const dollars = Math.floor(cents / 100);
  const remainder = cents % 100;
  return `$${dollars}.${String(remainder).padStart(2, '0')}`;
}
