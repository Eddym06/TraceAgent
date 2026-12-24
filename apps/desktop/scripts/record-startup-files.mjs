/**
 * Preload for one recorded Host launch: writes the path of every module, data file,
 * and native library the process opened to the file named by TA_STARTUP_FILES_OUT.
 */

import fs from 'node:fs'
import { registerHooks, syncBuiltinESMExports } from 'node:module'
import { fileURLToPath } from 'node:url'

const output = process.env.TA_STARTUP_FILES_OUT
if (output === undefined) throw new Error('TA_STARTUP_FILES_OUT must name the output file')
const files = new Set()

function record(target) {
  if (target instanceof URL || (typeof target === 'string' && target.startsWith('file:'))) files.add(fileURLToPath(target))
  else if (typeof target === 'string') files.add(target)
}

function wrap(owner, name, argument = 0) {
  const original = owner[name]
  owner[name] = function (...args) {
    record(args[argument])
    return original.apply(this, args)
  }
}

registerHooks({
  load(url, context, nextLoad) {
    if (url.startsWith('file:')) record(url)
    return nextLoad(url, context)
  },
})
for (const name of ['readFileSync', 'openSync', 'readFile']) wrap(fs, name)
wrap(fs.promises, 'readFile')
wrap(process, 'dlopen', 1)
syncBuiltinESMExports()

const write = fs.writeFileSync
process.on('exit', () => { write(output, JSON.stringify([...files])) })
