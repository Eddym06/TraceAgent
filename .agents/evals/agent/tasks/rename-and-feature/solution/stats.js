import { mean } from './math.js';

/**
 * Summarizes an array of numbers.
 * @param {number[]} values
 * @returns {{count: number, mean: number, min: number, max: number}}
 */
export function summary(values) {
  return {
    count: values.length,
    mean: mean(values),
    min: Math.min(...values),
    max: Math.max(...values),
  };
}
