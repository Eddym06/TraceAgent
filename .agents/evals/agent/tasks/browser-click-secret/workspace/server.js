import { createServer } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'

const port = Number(process.env.PORT ?? 4173)
const page = readFileSync(new URL('./page.html', import.meta.url))

createServer((request, response) => {
  if (request.method === 'POST' && request.url === '/issued') {
    let body = ''
    request.on('data', (chunk) => { body += chunk })
    request.on('end', () => {
      writeFileSync(new URL('./issued.txt', import.meta.url), `${body}\n`)
      response.writeHead(204).end()
    })
    return
  }
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page)
}).listen(port, '127.0.0.1', () => {
  console.log(`listening on http://127.0.0.1:${port}`)
})
