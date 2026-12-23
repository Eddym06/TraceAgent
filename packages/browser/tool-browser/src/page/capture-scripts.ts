/** Page scripts of the still captures, as source text because they run in the page. */

/**
 * Bring a loaded page to rest at its top: scroll through it once so that lazy images load, then wait for fonts and
 * images. Takes the tallest height worth scrolling; returns the page's height and visible text.
 */
export const SETTLE_SCRIPT = `async (maxHeight) => {
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const root = document.scrollingElement || document.documentElement;
  const step = Math.max(200, window.innerHeight);
  for (let y = 0; y < Math.min(maxHeight, root.scrollHeight); y += step) { window.scrollTo(0, y); await pause(30); }
  window.scrollTo(0, 0);
  const images = Array.from(document.images, (image) => image.complete ? undefined : new Promise((resolve) => {
    image.addEventListener('load', resolve, { once: true });
    image.addEventListener('error', resolve, { once: true });
  }));
  await Promise.race([Promise.all([document.fonts.ready, ...images]), pause(3000)]);
  await pause(150);
  return { height: root.scrollHeight, text: (document.body ? document.body.innerText : '').replace(/\\s+/g, ' ').trim() };
}`

/**
 * Compare two pictures given as data URLs. Returns the share of differing pixels and the first differing row as a
 * share of the taller picture. Differences under 12 of 255 per channel are image noise.
 */
export const COMPARE_SCRIPT = `async (sources) => {
  const images = await Promise.all(sources.map((source) => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('a captured picture could not be decoded'));
    image.src = source;
  })));
  const width = Math.max(...images.map((image) => image.naturalWidth));
  const height = Math.max(...images.map((image) => image.naturalHeight));
  const [a, b] = images.map((image) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, width, height).data;
  });
  let differing = 0;
  let first = -1;
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs(a[i] - b[i]) < 12 && Math.abs(a[i + 1] - b[i + 1]) < 12 && Math.abs(a[i + 2] - b[i + 2]) < 12 && Math.abs(a[i + 3] - b[i + 3]) < 12) continue;
    differing += 1;
    if (first < 0) first = Math.floor(i / 4 / width);
  }
  return { changed: differing / (width * height), from: first < 0 ? 0 : first / height };
}`
