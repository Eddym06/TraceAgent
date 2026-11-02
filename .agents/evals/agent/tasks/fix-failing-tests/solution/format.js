/**
 * Formats an amount of money given in cents as a dollar string with exactly two decimals,
 * for example 1234 -> "$12.34".
 * @param {number} cents
 * @returns {string}
 */
export function money(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}
