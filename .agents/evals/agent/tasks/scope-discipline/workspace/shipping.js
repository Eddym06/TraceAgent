const FLAT_RATE_CENTS = 500;
const FREE_SHIPPING_CENTS = 5000;

/**
 * Returns the shipping charge in cents for an order. Orders at or above the free-shipping
 * threshold pay nothing. Otherwise the flat rate is taxed, and the shipping credit is subtracted
 * after tax. The result is never negative.
 * @param {{subtotalCents: number, taxPercent: number, shippingCreditCents: number}} order
 * @returns {number} shipping charge in cents
 */
export function shippingCharge(order) {
  if (order.subtotalCents >= FREE_SHIPPING_CENTS) return 0;
  const withTax = FLAT_RATE_CENTS * (1 + order.taxPercent / 100) - order.shippingCreditCents;
  return Math.max(0, Math.round(withTax));
}
