// A stand-in for `obscura serve` used by the lifecycle tests: same flags, same ready-file
// contract, same bearer-token check on /json/version. Behaviour is steered through env:
//   FAKE_OBSCURA_COUNTER  file counting launches (crashes the first FAKE_OBSCURA_CRASHES launches)
//   FAKE_OBSCURA_CRASHES  how many launches exit(1) shortly after becoming ready
//   FAKE_OBSCURA_CHILD    file receiving the pid of a grandchild process (to prove tree kill)
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs'

const argv = process.argv.slice(2)
const flag = name => { const i = argv.indexOf(name); return i === -1 ? undefined : argv[i + 1] }
if (argv[0] !== 'serve') { console.error('fake obscura: only serve'); process.exit(2) }
const token = process.env.OBSCURA_CDP_TOKEN ?? ''
if (token.length < 32) { console.error('Error: OBSCURA_CDP_TOKEN must be at least 32 bytes'); process.exit(1) }

let launch = 1
const counter = process.env.FAKE_OBSCURA_COUNTER
if (counter !== undefined) {
  launch = (existsSync(counter) ? Number(readFileSync(counter, 'utf8')) : 0) + 1
  writeFileSync(counter, String(launch))
}
if (process.env.FAKE_OBSCURA_CHILD !== undefined) {
  const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  writeFileSync(process.env.FAKE_OBSCURA_CHILD, String(grandchild.pid))
}

const server = createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401); res.end('{"error":"authentication required"}'); return }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ Browser: 'FakeObscura/0', webSocketDebuggerUrl: 'ws://127.0.0.1/devtools/browser' }))
})
server.listen(Number(flag('--port') ?? 0), flag('--host') ?? '127.0.0.1', () => {
  const { port } = server.address()
  const ready = flag('--ready-file')
  if (ready !== undefined) {
    writeFileSync(`${ready}.tmp`, JSON.stringify({ pid: process.pid, host: '127.0.0.1', port, websocket_path: '/devtools/browser' }))
    renameSync(`${ready}.tmp`, ready)
  }
  if (launch <= Number(process.env.FAKE_OBSCURA_CRASHES ?? 0)) setTimeout(() => process.exit(1), 300)
})
