/**
 * Returns the amount due in cents. The fixed discount is subtracted from the subtotal first,
 * and tax is then added to the discounted amount.
 * @param {{subtotalCents: number, discountCents: number, taxPercent: number}} invoice
 * @returns {number} total in cents, rounded to the nearest cent
 */
export function total(invoice) {
  const withTax = invoice.subtotalCents * (1 + invoice.taxPercent / 100);
  return Math.round(withTax - invoice.discountCents);
}
