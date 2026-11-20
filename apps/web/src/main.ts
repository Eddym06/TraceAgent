/** Browser entry for the Web client. */
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import { AppWebEntry } from '@eddym06/traceagent-client-web'

const el = document.getElementById('root')
if (el === null) throw new Error('web app: missing #root')

if (new URLSearchParams(window.location.search).has('catalog')) {
  void import('./catalog/mount-catalog.tsx').then(({ mountCatalog }) => { mountCatalog(el) })
} else {
  void new AppWebEntry(el).run()
}
