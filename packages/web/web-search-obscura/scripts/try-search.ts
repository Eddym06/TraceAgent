/**
 * Standalone proof of the web-search engine, WITHOUT the agent or any TraceAgent service:
 * downloads and verifies the pinned Obscura if needed, starts it, runs real searches and one
 * page read, disposes it, and shows that no obscura process is left.
 *
 * Run from the repository root (Node 24):
 *   node packages/web/web-search-obscura/scripts/try-search.ts ["query one" "query two" ...]
 */

import { execFileSync } from 'node:child_process'
import { dshHomePath } from '@eddym06/traceagent-home-paths'
import { ObscuraSupervisor } from '../src/supervisor.ts'
import { ObscuraWeb } from '../src/provider.ts'

function obscuraProcesses(): string[] {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true })
      return out.split(/\r?\n/).filter(line => /^"obscura(-worker)?\.exe"/i.test(line)).map(line => line.split('","').slice(0, 2).join(' pid '))
    }
    const out = execFileSync('ps', ['-eo', 'pid,comm'], { encoding: 'utf8' })
    return out.split('\n').filter(line => /obscura/.test(line))
  } catch (error: unknown) {
    return [`(process listing failed: ${String(error)})`]
  }
}

const queries = process.argv.slice(2)
if (queries.length === 0) queries.push('TraceAgent github', 'node 24 release notes', 'obscura headless browser rust')

console.log('obscura processes before:', obscuraProcesses().length === 0 ? 'none' : obscuraProcesses())
const supervisor = new ObscuraSupervisor({ home: dshHomePath(), log: (line) => { console.log(`[supervisor] ${line}`) } })
const web = new ObscuraWeb({ source: supervisor })
const began = Date.now()
supervisor.start()
let firstUrl: string | undefined
try {
  for (const query of queries) {
    const t0 = Date.now()
    const result = await web.search({ query, maxResults: 5 })
    console.log(`\n=== search "${query}": ${String(result.sources.length)} results in ${String(Date.now() - t0)} ms (cold start included for the first)`)
    for (const [index, source] of result.sources.entries()) {
      console.log(`${String(index + 1)}. ${source.title ?? '(no title)'}\n   ${source.url}\n   ${(source.snippet ?? '').slice(0, 160)}`)
    }
    firstUrl ??= result.sources[0]?.url
  }
  const again = Date.now()
  await web.search({ query: queries[0] ?? '' })
  console.log(`\nrepeat of the first query served from cache in ${String(Date.now() - again)} ms`)
  if (firstUrl !== undefined) {
    const t0 = Date.now()
    const page = await web.readPage(firstUrl)
    console.log(`\n=== read ${firstUrl}\nfinal url: ${page.url}  status: ${String(page.status)}  chars: ${String(page.text.length)}  truncated: ${String(page.truncated)}  (${String(Date.now() - t0)} ms)`)
    console.log(page.text.slice(0, 600).replace(/\n{3,}/g, '\n\n'))
  }
  try {
    await web.readPage('http://127.0.0.1:9/')
  } catch (error: unknown) {
    console.log(`\nprivate address refused: ${(error as { code?: string }).code ?? ''} ${(error as Error).message}`)
  }
  console.log('\nstatus before dispose:', supervisor.status())
  console.log('obscura processes while running:', obscuraProcesses())
} finally {
  await supervisor.dispose()
}
await new Promise(resolve => setTimeout(resolve, 500))
const left = obscuraProcesses()
console.log('\nstatus after dispose:', supervisor.status())
console.log('obscura processes after dispose:', left.length === 0 ? 'none' : left)
console.log(`total ${String(Date.now() - began)} ms`)
process.exit(left.length === 0 ? 0 : 1)
