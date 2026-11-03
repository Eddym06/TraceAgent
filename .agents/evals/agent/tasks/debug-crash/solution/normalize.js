/**
 * Normalizes one raw record for reporting: trims the customer name, converts the amount to a number,
 * and trims and lowercases each tag. A missing `tags` field is treated as an empty list.
 * @param {{id: string, customer: string, amount: string|number, tags?: string[]}} record
 * @returns {{id: string, customer: string, amount: number, tags: string[]}}
 */
export function normalize(record) {
  return {
    id: record.id,
    customer: record.customer.trim(),
    amount: Number(record.amount),
    tags: (record.tags ?? []).map((tag) => tag.trim().toLowerCase()),
  };
}
