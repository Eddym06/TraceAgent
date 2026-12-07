import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = resolve(root, '..', '..')
const distDir = resolve(root, 'dist')
const publicDir = resolve(root, 'public')

const UPDATE_FILE_RE = /^UPDATE(?:v?(.+))?\.md$/i

function readRootVersion() {
  for (const candidate of [resolve(repoRoot, 'package.json'), resolve(root, 'package.json')]) {
    if (!existsSync(candidate)) continue
    try {
      const parsed = JSON.parse(readFileSync(candidate, 'utf8'))
      if (typeof parsed.version === 'string' && parsed.version !== '') return parsed.version
    } catch {
      // Ignore unreadable manifest and continue fallback chain.
    }
  }
  return '0.1.5-rc.2'
}

function readUpdateReleaseFile() {
  for (const dir of [repoRoot, root]) {
    if (!existsSync(dir)) continue
    try {
      const entries = readdirSync(dir)
        .filter((name) => UPDATE_FILE_RE.test(name))
        .sort()
      const file = entries.at(-1)
      if (!file) continue
      const match = UPDATE_FILE_RE.exec(file)
      const version = match?.[1]?.trim() || readRootVersion()
      const markdown = readFileSync(resolve(dir, file), 'utf8').slice(0, 65_536)
      return { updateFile: file, updateVersion: version, updateMarkdown: markdown }
    } catch {
      // Ignore unreadable directory and try next candidate.
    }
  }
  return { updateFile: 'UPDATE.md', updateVersion: readRootVersion(), updateMarkdown: '' }
}

rmSync(distDir, { recursive: true, force: true })
mkdirSync(distDir, { recursive: true })
cpSync(publicDir, distDir, { recursive: true })

const owner = process.env.VERCEL_GIT_REPO_OWNER || 'Eddym06'
const slug = process.env.VERCEL_GIT_REPO_SLUG || 'TraceAgent'
const commitSha = process.env.VERCEL_GIT_COMMIT_SHA || ''
const release = readUpdateReleaseFile()

const metadata = {
  schemaVersion: 2,
  product: 'TraceAgent',
  version: readRootVersion(),
  repo: `${owner}/${slug}`,
  branch: process.env.VERCEL_GIT_COMMIT_REF || 'main',
  commitSha,
  commitShort: commitSha ? commitSha.slice(0, 7) : '',
  commitMessage: process.env.VERCEL_GIT_COMMIT_MESSAGE || '',
  commitAuthor: process.env.VERCEL_GIT_COMMIT_AUTHOR_LOGIN || '',
  publishedAt: new Date().toISOString(),
  updateFile: release.updateFile,
  updateVersion: release.updateVersion,
  updateMarkdown: release.updateMarkdown,
}

writeFileSync(resolve(distDir, 'version-meta.json'), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8')
console.log(
  `updater-web: built dist/ (version=${metadata.version}, updateFile=${metadata.updateFile}, sha=${metadata.commitShort || 'local'})`,
)
