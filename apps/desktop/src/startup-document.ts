/** Self-contained recovery document for an unavailable shell renderer or preload. */

import type { DesktopLocale } from './locale.ts'

/** Inline TraceAgent palette (`--ta-canvas`, `--ta-ink`, `--ta-err`); this page loads no other resource. */
const EMERGENCY_STYLE = [
  ':root{color-scheme:light dark;--c:oklch(.9672 .0041 271.4);--i:oklch(.2 .025 265);--m:oklch(.5 .016 265);',
  '--e:oklch(.56 .2 25);--es:oklch(.56 .2 25/.07);--l:oklch(.2 .03 265/.5);',
  'font:14px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--c);color:var(--i)}',
  '@media (prefers-color-scheme:dark){:root{--c:oklch(.1869 .0107 268.1);--i:oklch(.96 .006 265);--m:oklch(.68 .012 265);',
  '--e:oklch(.7 .19 25);--es:oklch(.7 .19 25/.16);--l:oklch(1 0 0/.36)}}',
  'body{max-width:640px;margin:12vh auto;padding:24px}h1{font-size:20px;font-weight:600;margin:0 0 8px}p{color:var(--m);margin:0 0 8px}',
  'pre{margin:20px 0;padding:14px 16px;border:1px solid var(--e);border-radius:10px;background:var(--es);',
  'font:12px/1.6 ui-monospace,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}',
  'form{display:inline-block;margin:0 8px 8px 0}button{min-height:36px;padding:0 16px;border:1px solid var(--l);',
  'border-radius:6px;background:transparent;color:inherit;font:inherit;font-weight:500;cursor:pointer}',
].join('')

/**
 * Render escaped diagnostics without depending on application resource files.
 * @param locale - Shell-owned translations.
 * @param message - Failure details displayed as plain text.
 * @param profileRecovery - Whether the initialized application can repair its profile.
 * @returns An HTML document suitable for an isolated emergency window.
 */
export function startupFailureDocument(locale: DesktopLocale, message: string, profileRecovery = false): string {
  const escape = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
  return `<!doctype html><html lang="${locale.id}"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action traceagent-recovery:">
<title>${escape(locale.messages.startupFailed)}</title>
<style>${EMERGENCY_STYLE}</style>
<main><h1>${escape(locale.messages.startupFailed)}</h1><p>${escape(locale.messages.startupReinstallAdvice)}</p>
${profileRecovery ? `<p>${escape(locale.messages.startupConfigurationAdvice)}</p>` : ''}
<pre role="alert">${escape(message)}</pre>
<form action="traceagent-recovery://restart"><button>${escape(locale.messages.restartApplication)}</button></form>
${profileRecovery ? `<form action="traceagent-recovery://plugins"><button>${escape(locale.messages.disableThirdPartyPlugins)}</button></form>
<form action="traceagent-recovery://reset"><button>${escape(locale.messages.resetConfiguration)}</button></form>` : ''}
</main></html>`
}
