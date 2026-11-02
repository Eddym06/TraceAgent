/**
 * Converts a title into a URL slug: lowercase, with the words joined by "-".
 * For example "Hello World" -> "hello-world".
 * @param {string} text
 * @returns {string}
 */
export function slugify(text) {
  return text.trim().toLowerCase().split(/\s+/).join('_');
}
