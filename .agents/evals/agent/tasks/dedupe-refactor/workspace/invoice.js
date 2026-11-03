/**
 * Returns an invoice line: the description, a colon, and the amount.
 * @param {string} description
 * @param {number} cents
 * @returns {string}
 */
export function invoiceLine(description, cents) {
  return `${description}: ${formatPrice(cents)}`;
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
