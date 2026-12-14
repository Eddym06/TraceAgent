/**
 * The document a drawing runs in: two nested sandboxed frames.
 *
 * The drawing's frame has no origin, and its parent frame, which this module also
 * writes, forbids every frame navigation. A sandboxed frame may otherwise
 * navigate itself to an address and send data that way, which its own policy
 * cannot prevent.
 */

/** Theme colours handed to a drawing as CSS variables. */
export interface WidgetTheme {
  readonly text: string
  readonly muted: string
  readonly border: string
  readonly surface: string
  readonly accent: string
  readonly scheme: 'light' | 'dark'
  readonly font: string
}

/** Tag of every message a frame posts, so unrelated messages are ignored. */
export const WIDGET_MESSAGE = 'ta-widget'

/** No network: scripts and styles inline only, images and fonts from data. */
const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "frame-src 'none'",
  "form-action 'none'",
].join('; ')

/** A value safe inside a `<style>` declaration. */
function cssValue(value: string): string {
  return value.replace(/[<>{};]/g, '').trim()
}

/** The drawing with its theme variables and the two calls it can make. */
function innerDocument(code: string, theme: WidgetTheme): string {
  const variables = [
    `--widget-text:${cssValue(theme.text)}`, `--widget-muted:${cssValue(theme.muted)}`,
    `--widget-border:${cssValue(theme.border)}`, `--widget-surface:${cssValue(theme.surface)}`,
    `--widget-accent:${cssValue(theme.accent)}`, `color-scheme:${theme.scheme}`,
  ].join(';')
  const bridge = `const send=(m)=>parent.postMessage(Object.assign({source:'${WIDGET_MESSAGE}'},m),'*');`
    + 'window.sendPrompt=(text)=>send({type:"prompt",text:String(text)});'
    + 'new ResizeObserver(()=>send({type:"size",height:Math.ceil(document.documentElement.getBoundingClientRect().height)}))'
    + '.observe(document.documentElement);'
  return '<!doctype html><html><head><meta charset="utf-8">'
    + `<style>:root{${variables}}html,body{margin:0;background:transparent;color:var(--widget-text);`
    + `font-family:${cssValue(theme.font)};font-size:14px}body{padding:2px}</style>`
    + `<script>${bridge}</script></head><body>${code}</body></html>`
}

/** Escape a document for a double-quoted `srcdoc` attribute. */
function attribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
}

/**
 * Build the outer frame's document around one drawing.
 * @param code - the HTML fragment or SVG the model wrote.
 * @param theme - colours and font of the app.
 * @returns a document for the card's `srcdoc`.
 */
export function widgetDocument(code: string, theme: WidgetTheme): string {
  const relay = 'const f=document.querySelector(\'iframe\');addEventListener(\'message\',(e)=>{'
    + `if(e.source!==f.contentWindow||!e.data||e.data.source!=='${WIDGET_MESSAGE}')return;`
    + 'if(e.data.type===\'size\')f.style.height=e.data.height+\'px\';parent.postMessage(e.data,\'*\')});'
  return '<!doctype html><html><head><meta charset="utf-8">'
    + `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`
    + `<style>html,body{margin:0;background:transparent;overflow:hidden;color-scheme:${theme.scheme}}`
    + 'iframe{display:block;width:100%;height:40px;border:0}</style></head><body>'
    + `<iframe sandbox="allow-scripts" title="drawing" srcdoc="${attribute(innerDocument(code, theme))}"></iframe>`
    + `<script>${relay}</script></body></html>`
}
