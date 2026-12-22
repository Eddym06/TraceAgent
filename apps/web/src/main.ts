/** Browser entry for the Web client. */
import '@fontsource-variable/geist/wght.css'
import '@fontsource-variable/geist-mono/wght.css'
import { AppWebEntry } from '@eddym06/traceagent-client-web'

// The worker explains an unreachable computer and carries phone notifications.
// Only a secure origin may register one: loopback, or the tailnet's HTTPS name.
if ('serviceWorker' in navigator && window.isSecureContext && /^https?:$/u.test(window.location.protocol)) {
  navigator.serviceWorker.register('/sw.js').catch((error: unknown) => { console.warn('[sw] registration failed', error) })
}

const el = document.getElementById('root')
if (el === null) throw new Error('web app: missing #root')

if (new URLSearchParams(window.location.search).has('catalog')) {
  void import('./catalog/mount-catalog.tsx').then(({ mountCatalog }) => { mountCatalog(el) })
} else {
  void new AppWebEntry(el).run()
}
