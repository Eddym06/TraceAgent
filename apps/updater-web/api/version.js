import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { newestUpdateFile, UPDATE_FILE_RE } from '../shared/release-order.js'

const REPO = 'Eddym06/TraceAgent'
const BRANCH = 'main'

function readBuildMeta() {
  const here = dirname(fileURLToPath(import.meta.url))
  for (const candidate of [
    resolve(here, '..', 'dist', 'version-meta.json'),
    resolve(here, '..', 'version-meta.json'),
  ]) {
    if (!existsSync(candidate)) continue
    try {
      return JSON.parse(readFileSync(candidate, 'utf8'))
    } catch {
      // Ignore malformed build metadata.
    }
  }
  return {}
}

function readPackageVersion() {
  try {
    const here = dirname(fileURLToPath(import.meta.url))
    const parsed = JSON.parse(readFileSync(resolve(here, '..', 'package.json'), 'utf8'))
    return typeof parsed.version === 'string' ? parsed.version : ''
  } catch {
    return ''
  }
}

async function fetchLatestGitHubCommit() {
  try {
    const response = await fetch(`https://api.github.com/repos/${REPO}/commits/${BRANCH}`, {
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'TraceAgent-Updater/1.0',
      },
      signal: AbortSignal.timeout(3000),
    })
    if (!response.ok) return null
    const data = await response.json()
    return {
      commitSha: typeof data.sha === 'string' ? data.sha : '',
      commitMessage: typeof data.commit?.message === 'string' ? data.commit.message.split('\n')[0] : '',
      commitAuthor: typeof data.author?.login === 'string'
        ? data.author.login
        : (typeof data.commit?.author?.name === 'string' ? data.commit.author.name : ''),
      publishedAt: typeof data.commit?.author?.date === 'string' ? data.commit.author.date : '',
    }
  } catch {
    return null
  }
}

async function fetchLiveUpdateMarkdown() {
  try {
    const response = await fetch(`https://api.github.com/repos/${REPO}/contents?ref=${BRANCH}`, {
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'TraceAgent-Updater/1.0',
      },
      signal: AbortSignal.timeout(3000),
    })
    if (!response.ok) return null
    const entries = await response.json()
    if (!Array.isArray(entries)) return null
    const files = entries
      .filter((entry) => entry && entry.type === 'file' && typeof entry.name === 'string' && UPDATE_FILE_RE.test(entry.name))
    const newestName = newestUpdateFile(files.map((entry) => entry.name))
    const matchEntry = files.find((entry) => entry.name === newestName)
    if (!matchEntry) return null
    const match = UPDATE_FILE_RE.exec(matchEntry.name)
    let markdown = ''
    if (typeof matchEntry.download_url === 'string') {
      const mdRes = await fetch(matchEntry.download_url, {
        headers: { 'user-agent': 'TraceAgent-Updater/1.0' },
        signal: AbortSignal.timeout(3000),
      })
      if (mdRes.ok) {
        markdown = (await mdRes.text()).slice(0, 65_536)
      }
    }
    return {
      updateFile: matchEntry.name,
      updateVersion: match?.[1]?.trim() || '',
      updateMarkdown: markdown,
    }
  } catch {
    return null
  }
}

export default async function handler(req, res) {
  const buildMeta = readBuildMeta()
  const envSha = process.env.VERCEL_GIT_COMMIT_SHA || buildMeta.commitSha || ''
  const [liveCommit, liveUpdate] = await Promise.all([
    envSha ? Promise.resolve(null) : fetchLatestGitHubCommit(),
    buildMeta.updateFile ? Promise.resolve(null) : fetchLiveUpdateMarkdown(),
  ])

  const commitSha = envSha || liveCommit?.commitSha || ''
  const commitShort = commitSha ? commitSha.slice(0, 7) : ''
  const host = req.headers?.host ? `https://${req.headers.host}` : 'https://actualizador-de-traceagent.vercel.app'
  const updateFile = buildMeta.updateFile || liveUpdate?.updateFile || 'UPDATE.md'
  const updateVersion = buildMeta.updateVersion || liveUpdate?.updateVersion || buildMeta.version || readPackageVersion()
  const updateMarkdown = buildMeta.updateMarkdown ?? liveUpdate?.updateMarkdown ?? ''

  const payload = {
    schemaVersion: 2,
    product: 'TraceAgent',
    version: buildMeta.version || readPackageVersion(),
    channel: BRANCH,
    repo: buildMeta.repo || REPO,
    branch: buildMeta.branch || BRANCH,
    commitSha,
    commitShort,
    commitMessage: process.env.VERCEL_GIT_COMMIT_MESSAGE || buildMeta.commitMessage || liveCommit?.commitMessage || '',
    commitAuthor: process.env.VERCEL_GIT_COMMIT_AUTHOR_LOGIN || buildMeta.commitAuthor || liveCommit?.commitAuthor || '',
    publishedAt: buildMeta.publishedAt || liveCommit?.publishedAt || new Date().toISOString(),
    updateFile,
    updateVersion,
    updateMarkdown,
    endpoints: {
      manifest: `${host}/api/version.json`,
      desktop: {
        'win-x64': `${host}/_/harness/desktop/stable/win-x64/`,
        'mac-arm64': `${host}/_/harness/desktop/stable/mac-arm64/`,
        'mac-x64': `${host}/_/harness/desktop/stable/mac-x64/`,
      },
    },
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Cache-Control', 'public, max-age=15, s-maxage=30, stale-while-revalidate=60')
  res.status(200).send(JSON.stringify(payload, null, 2))
}
