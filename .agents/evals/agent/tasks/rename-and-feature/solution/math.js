/**
 * Returns the arithmetic mean of an array of numbers: their sum divided by how many there are.
 * @param {number[]} values
 * @returns {number}
 */
export function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * Returns the median of a non-empty array of numbers: the middle value of the sorted array,
 * or the mean of the two middle values when the count is even.
 * @param {number[]} values
 * @returns {number}
 */
export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
