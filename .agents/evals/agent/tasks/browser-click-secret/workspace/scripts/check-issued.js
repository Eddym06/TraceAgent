import { existsSync, readFileSync } from 'node:fs'

const file = new URL('../issued.txt', import.meta.url)
if (!existsSync(file) || readFileSync(file, 'utf8').trim() === '') {
  console.error('the page never issued an access code')
  process.exit(1)
}
