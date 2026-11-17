// Static server for the isolated mobile sketch. Serves index.html only, on all interfaces so a phone on the same Wi-Fi can open it.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const port = Number(process.argv[2] ?? 3110)
const file = fileURLToPath(new URL('./index.html', import.meta.url))

createServer(async (req, res) => {
  if (req.url?.split('?')[0] !== '/') {
    res.writeHead(404).end('not found')
    return
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
  res.end(await readFile(file))
}).listen(port, '0.0.0.0', () => { console.log(`sketch on http://0.0.0.0:${port}/`) })
