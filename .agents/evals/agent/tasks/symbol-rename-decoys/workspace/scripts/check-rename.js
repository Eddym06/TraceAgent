// Fails while the old function name is still used as code. Strings, the hooks key and legacy.js are exempt.
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const dir = new URL('../lib/', import.meta.url)
const problems = []
for (const name of readdirSync(dir)) {
  const text = readFileSync(fileURLToPath(new URL(name, dir)), 'utf8')
  if (name === 'legacy.js') {
    if (!text.includes('const fetchUser = ')) problems.push('legacy.js lost its own local fetchUser')
    continue
  }
  if (/\bfetchUser\s*\(/.test(text)) problems.push(`${name} still calls or declares fetchUser(`)
  if (/import\s*\{[^}]*\bfetchUser\b/.test(text)) problems.push(`${name} still imports fetchUser`)
  if (/export\s*\{[^}]*\bfetchUser\b/.test(text)) problems.push(`${name} still exports fetchUser`)
  if (name === 'users.js' && !text.includes("'fetchUser failed: no user '")) problems.push('users.js changed the error message text')
  if (name === 'config.js' && !text.includes('fetchUser:')) problems.push('config.js changed the hooks key')
}
if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exit(1)
}
