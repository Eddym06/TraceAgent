import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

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

export default async function handler(req, res) {
  const buildMeta = readBuildMeta()
  const envSha = process.env.VERCEL_GIT_COMMIT_SHA || buildMeta.commitSha || ''
  const live = envSha ? null : await fetchLatestGitHubCommit()

  const commitSha = envSha || live?.commitSha || ''
  const commitShort = commitSha ? commitSha.slice(0, 7) : ''
  const host = req.headers?.host ? `https://${req.headers.host}` : 'https://actualizador-de-traceagent.vercel.app'

  const payload = {
    schemaVersion: 1,
    product: 'TraceAgent',
    version: buildMeta.version || '0.1.5-rc.2',
    channel: BRANCH,
    repo: buildMeta.repo || REPO,
    branch: buildMeta.branch || BRANCH,
    commitSha,
    commitShort,
    commitMessage: process.env.VERCEL_GIT_COMMIT_MESSAGE || buildMeta.commitMessage || live?.commitMessage || '',
    commitAuthor: process.env.VERCEL_GIT_COMMIT_AUTHOR_LOGIN || buildMeta.commitAuthor || live?.commitAuthor || '',
    publishedAt: buildMeta.publishedAt || live?.publishedAt || new Date().toISOString(),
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
