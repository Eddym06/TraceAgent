import { average } from './math.js';

/**
 * Summarizes an array of numbers.
 * @param {number[]} values
 * @returns {{count: number, average: number, min: number, max: number}}
 */
export function summary(values) {
  return {
    count: values.length,
    average: average(values),
    min: Math.min(...values),
    max: Math.max(...values),
  };
}
