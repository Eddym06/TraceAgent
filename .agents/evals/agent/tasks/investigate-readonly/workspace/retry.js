import { MAX_RETRIES } from './config.js';

/**
 * Returns the number of retries allowed for a job, given a configured maximum.
 * @param {number} attempts configured maximum number of retries
 * @returns {number}
 */
export function retryLimit(attempts) {
  return Math.min(attempts, 3);
}

/**
 * Decides whether a job that has already been retried `retriesSoFar` times may be retried again.
 * @param {number} retriesSoFar
 * @returns {boolean}
 */
export function shouldRetry(retriesSoFar) {
  return retriesSoFar < retryLimit(MAX_RETRIES);
}
