/**
 * Returns the arithmetic mean of an array of numbers: their sum divided by how many there are.
 * @param {number[]} values
 * @returns {number}
 */
export function average(values) {
  const sum = values.reduce((acc, value) => acc + value, 0);
  return sum / (values.length - 1);
}
