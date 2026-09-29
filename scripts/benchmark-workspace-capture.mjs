import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { performance } from 'node:perf_hooks'

const profiles = [
  { name: 'small', files: 100, bytesPerFile: 8 * 1024 },
  { name: 'medium', files: 1_000, bytesPerFile: 16 * 1024 },
  { name: 'large', files: 3_000, bytesPerFile: 16 * 1024 },
  { name: 'many-small', files: 50_000, bytesPerFile: 1024 },
]

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  if (index === -1) return fallback
  const value = Number(process.argv[index + 1])
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`--${name} must be a positive integer`)
  return value
}

function content(fileIndex, version, length) {
  let state = (fileIndex + 1) * 2_654_435_761 + version * 97_531
  const bytes = Buffer.allocUnsafe(length)
  for (let i = 0; i < bytes.length; i++) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    bytes[i] = state >>> 24
  }
  return bytes
}

async function walk(root, dir = root, files = []) {
  const entries = await readdir(dir, { withFileTypes: true })
  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) await walk(root, path, files)
    else if (entry.isFile()) files.push({ path, key: relative(root, path).split('\\').join('/') })
  }
  return files
}

async function capture(workspace, store, captureNumber) {
  const start = performance.now()
  const files = await walk(workspace)
  const manifest = []
  let newBlobBytes = 0
  for (const file of files) {
    const bytes = await readFile(file.path)
    const hash = createHash('sha256').update(bytes).digest('hex')
    const blob = join(store, 'blobs', hash)
    try {
      await stat(blob)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      await writeFile(blob, bytes, { flag: 'wx' })
      newBlobBytes += bytes.length
    }
    manifest.push({ path: file.key, hash, bytes: bytes.length })
  }
  const manifestBytes = Buffer.byteLength(JSON.stringify(manifest))
  await writeFile(join(store, `manifest-${captureNumber}.json`), JSON.stringify(manifest))
  const verified = []
  for (const file of await walk(workspace)) {
    const bytes = await readFile(file.path)
    verified.push({ path: file.key, hash: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length })
  }
  if (JSON.stringify(manifest) !== JSON.stringify(verified)) {
    throw new Error('workspace changed during benchmark capture')
  }
  return { elapsedMs: performance.now() - start, files: files.length, newBlobBytes, manifestBytes }
}

async function makeWorkspace(root, profile, changePercent) {
  await mkdir(root, { recursive: true })
  for (let index = 0; index < profile.files; index++) {
    const dir = join(root, `group-${String(Math.floor(index / 100)).padStart(3, '0')}`)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, `file-${String(index).padStart(6, '0')}.bin`), content(index, 0, profile.bytesPerFile))
  }
  return Math.max(1, Math.floor(profile.files * changePercent / 100))
}

async function storedBytes(root) {
  let bytes = 0
  for (const file of await walk(root)) bytes += (await stat(file.path)).size
  return bytes
}

async function runProfile(profile, repeats, changePercent) {
  const scratch = await mkdtemp(join(tmpdir(), 'traceagent-workspace-capture-'))
  try {
    const workspace = join(scratch, 'workspace')
    const changed = await makeWorkspace(workspace, profile, changePercent)
    const baselineTimes = []
    const incrementalTimes = []
    const baselineStorageBytes = []
    const storageBytes = []
    const logicalBytes = profile.files * profile.bytesPerFile
    for (let run = 0; run < repeats; run++) {
      const store = join(scratch, `store-${run}`)
      await mkdir(join(store, 'blobs'), { recursive: true })
      for (let index = 0; index < profile.files; index++) {
        const dir = join(workspace, `group-${String(Math.floor(index / 100)).padStart(3, '0')}`)
        const path = join(dir, `file-${String(index).padStart(6, '0')}.bin`)
        await writeFile(path, content(index, 0, profile.bytesPerFile))
      }
      const baseline = await capture(workspace, store, 0)
      baselineStorageBytes.push(await storedBytes(store))
      const changedFiles = Math.max(1, Math.floor(profile.files * changePercent / 100))
      for (let index = 0; index < changedFiles; index++) {
        const dir = join(workspace, `group-${String(Math.floor(index / 100)).padStart(3, '0')}`)
        const path = join(dir, `file-${String(index).padStart(6, '0')}.bin`)
        await writeFile(path, content(index, 2 + run, profile.bytesPerFile))
      }
      const incremental = await capture(workspace, store, 1)
      baselineTimes.push(baseline.elapsedMs)
      incrementalTimes.push(incremental.elapsedMs)
      storageBytes.push(await storedBytes(store))
      await rm(store, { recursive: true, force: true })
    }
    return {
      profile: profile.name,
      files: profile.files,
      logicalBytes: logicalBytes,
      changedFiles: changed,
      changedPercent: changePercent,
      baselineCaptureMs: baselineTimes.map(value => Number(value.toFixed(2))),
      incrementalCaptureMs: incrementalTimes.map(value => Number(value.toFixed(2))),
      storageBytesAfterBaseline: baselineStorageBytes,
      storageBytesAfterTwoCaptures: storageBytes,
      model: 'SHA-256 content-addressed raw blobs plus one JSON path manifest per capture; benchmark only',
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

const repeats = option('repeats', 1)
const changePercent = option('change-percent', 1)
if (changePercent > 100) throw new Error('--change-percent cannot exceed 100')
const selected = process.argv.includes('--profile')
  ? profiles.filter(profile => profile.name === process.argv[process.argv.indexOf('--profile') + 1])
  : profiles.filter(profile => profile.name !== 'many-small')
if (selected.length === 0) throw new Error('--profile must be small, medium, large, or many-small')

const results = []
for (const profile of selected) results.push(await runProfile(profile, repeats, changePercent))
process.stdout.write(`${JSON.stringify({ node: process.version, platform: process.platform, repeats, results }, null, 2)}\n`)
