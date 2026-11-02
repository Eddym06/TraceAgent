/**
 * Parses a duration string into a total number of seconds. The accepted forms are described in README.md.
 * @param {string} text
 * @returns {number} total seconds, a non-negative integer
 * @throws {RangeError} when the input is empty or does not match the format
 */
export function parseDuration(text) {
  throw new Error('not implemented');
}

/**
 * Formats a number of seconds as a duration string. The output format is described in README.md.
 * @param {number} seconds a non-negative integer
 * @returns {string}
 * @throws {RangeError} when seconds is negative or not an integer
 */
export function formatDuration(seconds) {
  throw new Error('not implemented');
}
