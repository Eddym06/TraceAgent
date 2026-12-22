/*
 * The installed phone app's service worker. It caches nothing: a copy of an
 * interface that can run shell commands is not something to keep on a phone.
 * It answers a navigation that cannot reach the computer with an explanation,
 * and it is what lets a phone show notifications.
 */

const COPY = {
  en: {
    title: 'Your computer is not answering',
    body: 'Check that it is on and awake, that TraceAgent is open there, and that Tailscale is on here and on the computer.',
    retry: 'Try again',
  },
  es: {
    title: 'Tu equipo no responde',
    body: 'Comprueba que está encendido y despierto, que TraceAgent está abierto en él y que Tailscale está activado aquí y en el equipo.',
    retry: 'Reintentar',
  },
}

/** Proxy answers that mean the computer is up and TraceAgent is not. */
const UNREACHABLE = new Set([502, 503, 504])

const offline = () => {
  const lang = self.navigator.language.startsWith('es') ? 'es' : 'en'
  const copy = COPY[lang]
  return new Response(`<!doctype html><html lang="${lang}"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>TraceAgent</title>
<style>body{margin:0;min-height:100dvh;display:grid;place-content:center;gap:14px;padding:32px;background:#0c0d0f;color:#f2f2f3;font:16px/1.5 system-ui,sans-serif;text-align:center}
h1{margin:0;font-size:20px}p{margin:0;color:#a5a7ad;max-width:32ch}
a{justify-self:center;margin-top:6px;padding:12px 24px;border-radius:999px;background:#f2f2f3;color:#0c0d0f;font-weight:600;text-decoration:none}</style>
<h1>${copy.title}</h1><p>${copy.body}</p><a href="/">${copy.retry}</a>`, {
    status: 503,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  })
}

self.addEventListener('install', () => { self.skipWaiting() })
self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()) })

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return
  event.respondWith(fetch(event.request).then(
    response => (UNREACHABLE.has(response.status) ? offline() : response),
    () => offline(),
  ))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(
    windows => (windows[0] === undefined ? self.clients.openWindow('/') : windows[0].focus()),
  ))
})
