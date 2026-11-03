/**
 * Parses a duration string into a total number of seconds. The accepted forms are described in README.md.
 * @param {string} text
 * @returns {number} total seconds, a non-negative integer
 * @throws {RangeError} when the input is empty or does not match the format
 */
export function parseDuration(text) {
  if (typeof text !== 'string') {
    throw new RangeError('duration must be a string');
  }
  const trimmed = text.trim();
  if (trimmed === '') {
    throw new RangeError('duration is empty');
  }
  const match = /^(?:(\d+)d)?\s*(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?$/.exec(trimmed);
  if (!match) {
    throw new RangeError(`invalid duration: ${text}`);
  }
  const [, days = 0, hours = 0, minutes = 0, seconds = 0] = match;
  return Number(days) * 86400 + Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

/**
 * Formats a number of seconds as a duration string. The output format is described in README.md.
 * @param {number} seconds a non-negative integer
 * @returns {string}
 * @throws {RangeError} when seconds is negative or not an integer
 */
export function formatDuration(seconds) {
  if (!Number.isInteger(seconds) || seconds < 0) {
    throw new RangeError(`seconds must be a non-negative integer: ${seconds}`);
  }
  if (seconds === 0) {
    return '0s';
  }
  const units = [
    ['d', 86400],
    ['h', 3600],
    ['m', 60],
    ['s', 1],
  ];
  const parts = [];
  let rest = seconds;
  for (const [unit, size] of units) {
    const count = Math.floor(rest / size);
    if (count > 0) {
      parts.push(`${count}${unit}`);
    }
    rest -= count * size;
  }
  return parts.join(' ');
}
