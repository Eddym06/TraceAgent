import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { BrowserManager } from '../packages/browser/tool-browser/src/session.ts'

const pages = [
  {
    name: 'catalog',
    title: 'Local product catalog',
    rows: 36,
    change: 'Updated: 3 products are in stock',
  },
  {
    name: 'search',
    title: 'Local search results',
    rows: 28,
    change: 'Search complete: 2 matching items',
  },
  {
    name: 'orders',
    title: 'Local orders table',
    rows: 44,
    change: 'Order 1044 changed to shipped',
  },
] as const

function pageHtml(title: string, rows: number, change: string): string {
  const entries = Array.from({ length: rows }, (_, index) =>
    `<tr><td>${String(1000 + index)}</td><td>Item ${String(index + 1)}</td><td>Available</td></tr>`,
  ).join('')
  return `<!doctype html><html><head><title>${title}</title></head><body>
    <h1>${title}</h1><p>Local benchmark fixture with ${String(rows)} rows.</p>
    <label for="filter">Filter items</label><input id="filter" type="search" value="all">
    <button id="refresh" onclick="document.querySelector('#status').textContent=${JSON.stringify(change)}">Refresh</button>
    <p id="status">Ready</p><table><thead><tr><th>ID</th><th>Name</th><th>Status</th></tr></thead>
    <tbody>${entries}</tbody></table></body></html>`
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Local benchmark server did not bind a TCP port.')
  return address.port
}

function approxTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

async function main(): Promise<void> {
  const server = createServer((request, response) => {
    const page = pages.find(candidate => request.url === `/${candidate.name}`)
    if (page === undefined) {
      response.writeHead(404).end('Not found')
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(pageHtml(page.title, page.rows, page.change))
  })
  const port = await listen(server)
  const manager = new BrowserManager({ headless: true, paceMs: 0, viewport: { width: 1280, height: 800 } })
  const measurements: Array<{ page: string; fullTokens: number; deltaTokens: number; savedPercent: number }> = []

  try {
    const session = await manager.session('traceagent-bench')
    const tab = await session.tab()
    for (const fixture of pages) {
      await tab.page.goto(`http://127.0.0.1:${String(port)}/${fixture.name}`)
      const fullBefore = await tab.fullView('page', 50_000, { count: 1, active: 1 })
      await tab.page.locator('#refresh').click()
      const delta = await tab.afterAction({ count: 1, active: 1 }, 50_000)
      const fullAfter = await tab.fullView('page', 50_000, { count: 1, active: 1 })
      const fullTokens = approxTokens(fullAfter)
      const deltaTokens = approxTokens(delta)
      measurements.push({
        page: fixture.name,
        fullTokens,
        deltaTokens,
        savedPercent: Math.round((1 - deltaTokens / fullTokens) * 100),
      })
      if (fullBefore.length === 0) throw new Error(`${fixture.name}: empty baseline observation`)
    }
  } finally {
    await manager.dispose()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  }

  const fullTotal = measurements.reduce((total, result) => total + result.fullTokens, 0)
  const deltaTotal = measurements.reduce((total, result) => total + result.deltaTokens, 0)
  console.log('Approximate token count (characters / 4; same model-independent estimate for each view)')
  for (const result of measurements) {
    console.log(`${result.page}: full=${String(result.fullTokens)} delta=${String(result.deltaTokens)} saved=${String(result.savedPercent)}%`)
  }
  console.log(`total: full=${String(fullTotal)} delta=${String(deltaTotal)} saved=${String(Math.round((1 - deltaTotal / fullTotal) * 100))}%`)
}

await main()
