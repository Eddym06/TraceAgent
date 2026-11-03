/**
 * Returns the arithmetic mean of an array of numbers: their sum divided by how many there are.
 * @param {number[]} values
 * @returns {number}
 */
export function average(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
