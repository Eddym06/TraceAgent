/**
 * What counts as HTML worth previewing, and the policy every preview document
 * runs under. The preview executes code an agent wrote, so it is never given the
 * app's origin: the iframe is sandboxed without `allow-same-origin`, and this
 * policy additionally cuts every network channel except fetching images, styles,
 * scripts and fonts, so a previewed page cannot send data anywhere.
 */

const HTML_LANGUAGES = new Set(['html', 'htm', 'xhtml'])

/** A document that announces itself, for fences that name no language. */
const HTML_DOCUMENT = /^\s*(?:<!doctype\s+html|<html[\s>])/i

/**
 * Whether a code fence is HTML the user can preview.
 * @param lang - the fence's language, if it names one.
 * @param code - the fence's source.
 * @returns true for an `html`, `htm` or `xhtml` fence, or an unnamed fence that is a whole HTML document.
 */
export function isHtmlSource(lang: string | undefined, code: string): boolean {
  const name = lang?.trim().toLowerCase()
  if (name !== undefined && name !== '') return HTML_LANGUAGES.has(name)
  return HTML_DOCUMENT.test(code)
}

/**
 * Content-Security-Policy of a preview. Loading resources is allowed so pages
 * that pull a stylesheet, a font or a library from a CDN still work; `fetch`,
 * XHR, WebSockets, frames and form posts are not.
 */
export const PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' https:",
  "style-src 'unsafe-inline' https:",
  'img-src data: blob: https:',
  'font-src data: https:',
  'media-src data: blob: https:',
  "connect-src 'none'",
  "frame-src 'none'",
  "form-action 'none'",
].join('; ')

const POLICY = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`

/**
 * Put the preview policy into an HTML document before any of its own content can run.
 * @param html - the fence's source: a whole document, a document without a head, or a fragment.
 * @returns the document to load in the sandboxed frame; a fragment is wrapped in a minimal page.
 */
export function previewDocument(html: string): string {
  const head = /<head(?:\s[^>]*)?>/i.exec(html)
  if (head !== null) {
    const at = head.index + head[0].length
    return html.slice(0, at) + POLICY + html.slice(at)
  }
  const root = /<html(?:\s[^>]*)?>/i.exec(html)
  if (root !== null) {
    const at = root.index + root[0].length
    return `${html.slice(0, at)}<head>${POLICY}</head>${html.slice(at)}`
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)
  if (doctype !== null) {
    const at = doctype[0].length
    return `${html.slice(0, at)}<head>${POLICY}</head>${html.slice(at)}`
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${POLICY}</head><body>${html}</body></html>`
}
