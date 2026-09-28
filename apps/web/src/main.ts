/** Browser entry for the Web client. */
import { AppWebEntry } from '@eddym06/traceagent-client-web'

const el = document.getElementById('root')
if (el === null) throw new Error('web app: missing #root')
void new AppWebEntry(el).run()
