/** `.env` files through the ordinary file and shell tools: read with labels, edited with labels, real on disk. */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import * as FsPolicy from '@eddym06/traceagent-fs-observation-policy'
import { ToolCallId } from '@eddym06/traceagent-llm'
import * as ToolFs from '@eddym06/traceagent-tool-fs'
import * as ToolFsSearch from '@eddym06/traceagent-tool-fs-search'
import { mountHarness, typing } from './harness.ts'
import type { Harness } from './harness.ts'

const KEY = 'sk-proj-FAKE1234567890abcd'
const PASSWORD = 'FAKE-p@ss-w0rd'
const ENV = [
  '# Main settings', `export OPENAI_API_KEY="${KEY}"  # from the dashboard`, `#OLD_KEY=${KEY}x`, 'PORT=3000',
  `DATABASE_URL=postgres://app:${PASSWORD}@db:5432/shop`, 'DB_PASSWORD=postgres', '',
].join('\r\n')

const open: Harness[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const harness of open.splice(0)) await harness.dispose()
})

interface Bench extends Harness {
  use(tool: string, args: Record<string, unknown>): Promise<{ failed: boolean; text: string }>
  write(name: string, text: string): void
  disk(name: string): string
}

async function bench(files: Record<string, string> = { '.env': ENV }): Promise<Bench> {
  const put = (workspace: string, name: string, text: string): void => {
    mkdirSync(join(workspace, name, '..'), { recursive: true })
    writeFileSync(join(workspace, name), text)
  }
  const harness = await mountHarness([], {}, {
    prepare: (workspace) => { for (const [name, text] of Object.entries(files)) put(workspace, name, text) },
  })
  open.push(harness)
  await harness.ctx.plugin(LocalFileSystem, { cwd: harness.workspace })
  await harness.ctx.plugin(FsPolicy)
  await harness.ctx.plugin(ToolFs)
  await harness.ctx.plugin(ToolFsSearch, { sampleOverCapGlobResults: true })
  let calls = 0
  return {
    ...harness,
    write: (name, text) => { put(harness.workspace, name, text) },
    disk: name => readFileSync(join(harness.workspace, name), 'utf8'),
    async use(tool, args) {
      calls += 1
      const result = await harness.ctx.tools.execute({
        callId: ToolCallId(`e${String(calls)}`), name: tool, arguments: args, agent: harness.agent, signal: new AbortController().signal,
      })
      const text = JSON.stringify(result.isError ? result.error.message : result.value) + JSON.stringify(result.content)
      return { failed: result.isError, text }
    },
  }
}

const bash = (command: string): [string, Record<string, unknown>] => ['bash', { command, description: 'Look' }]

describe('reading a .env file', () => {
  it.each<[string, [string, Record<string, unknown>]]>([
    ['read', ['read', { file_path: '.env' }]],
    ['the shell', bash('cat .env')],
    ['the shell without its name', bash('cat .e*')],
    ['a program that lists the environment', bash('set -a; . ./.env; env')],
    ['a search', ['grep', { pattern: 'KEY|PASS|URL', include: '.env*' }]],
    ['a diff', bash('git init -q . && git diff --no-index /dev/null .env')],
  ])('shows labels through %s, as the first thing the agent does', async (_name, [tool, args]) => {
    const b = await bench()
    const { text } = await b.use(tool, args)
    expect(text).toContain('[EnvyLock:')
    expect(text).not.toContain(KEY)
    expect(text).not.toContain(PASSWORD)
    expect(text).not.toMatch(/DB_PASSWORD=.{0,2}postgres/)
  })

  it('shows settings, comments, and templates as they are', async () => {
    const b = await bench({ '.env': ENV, '.env.example': 'OPENAI_API_KEY=your-key-here\nPORT=3000\n' })
    const own = await b.use('read', { file_path: '.env' })
    expect(own.text).toContain('PORT=3000')
    expect(own.text).toContain('from the dashboard')
    expect(own.text).toContain('postgres://app:[EnvyLock:DATABASE_URL.password]@db:5432/shop')
    expect((await b.use('read', { file_path: '.env.example' })).text).toContain('your-key-here')
  })

  it('labels a file made a moment ago by a command, and one behind a link', async () => {
    const b = await bench({})
    expect((await b.use(...bash(`mkdir -p apps/web && echo 'API_TOKEN=${KEY}' > apps/web/.env.local && cat apps/web/.env.local`))).text).not.toContain('FAKE1234567890abcd"')
    b.write('settings/secret.txt', `API_TOKEN=${KEY}2\n`)
    symlinkSync(join(b.workspace, 'settings/secret.txt'), join(b.workspace, '.env'))
    expect((await b.use('read', { file_path: '.env' })).text).toContain('[EnvyLock:API_TOKEN')
  })

  it('tells two values of one name apart, and keeps hiding one that was replaced', async () => {
    const b = await bench({ '.env': `API_KEY=${KEY}\nAPI_KEY=${KEY}22\n`, 'web/.env.local': `API_KEY=${KEY}33\n`, 'api/.env': `API_KEY=${KEY}\n` })
    expect((await b.use('read', { file_path: '.env' })).text).toContain('[EnvyLock:API_KEY#2]')
    expect((await b.use('read', { file_path: 'web/.env.local' })).text).toContain('[EnvyLock:API_KEY@web/.env.local]')
    expect((await b.use('read', { file_path: 'api/.env' })).text).toContain('API_KEY=[EnvyLock:API_KEY]')
    b.write('.env', 'API_KEY=FAKEnew123456\n')
    const { text } = await b.use(...bash(`printf '%s' '${KEY.slice(0, 9)}''${KEY.slice(9)}22'`))
    expect(text).not.toContain(`${KEY}22`)
  })
})

describe('editing a .env file', () => {
  it('changes only what the edit names, with real values on disk', async () => {
    const b = await bench()
    await b.use('read', { file_path: '.env' })
    const done = await b.use('edit', { file_path: '.env', old_string: 'PORT=3000', new_string: 'PORT=4000\nHOST=0.0.0.0' })
    expect(done.failed, done.text).toBe(false)
    expect(b.disk('.env')).toBe(ENV.replace('PORT=3000', 'PORT=4000\r\nHOST=0.0.0.0'))
    expect(done.text).not.toContain(KEY)
  })

  it('renames, moves, and requotes a value it never saw', async () => {
    const b = await bench()
    await b.use('read', { file_path: '.env' })
    const done = await b.use('write', {
      file_path: '.env',
      content: 'KEY=[EnvyLock:OPENAI_API_KEY]\nURL="mysql://app:[EnvyLock:DATABASE_URL.password]@db/x"\nP=\'[EnvyLock:DB_PASSWORD]\'\n',
    })
    expect(done.failed, done.text).toBe(false)
    expect(b.disk('.env')).toBe(`KEY=${KEY}\nURL="mysql://app:${PASSWORD}@db/x"\nP='postgres'\n`)
    const odd = 'FAKE "odd" #1 $x'
    b.write('.env', `ODD_KEY='${odd}'\n`)
    expect((await b.use('read', { file_path: '.env' })).text).toContain('[EnvyLock:ODD_KEY]')
    await b.use('edit', { file_path: '.env', old_string: "ODD_KEY='[EnvyLock:ODD_KEY]'", new_string: 'NEW_KEY=[EnvyLock:ODD_KEY]' })
    expect(b.disk('.env')).toBe(`NEW_KEY='${odd}'\n`)
  })

  it('refuses a label nothing is stored under, one outside a value, and one in another file', async () => {
    const b = await bench()
    await b.use('read', { file_path: '.env' })
    const edit = (text: string): Promise<{ failed: boolean; text: string }> => b.use('edit', { file_path: '.env', old_string: 'PORT=3000', new_string: text })
    expect((await edit('X=[EnvyLock:NOPE]')).text).toContain('nothing is stored under [EnvyLock:NOPE]')
    expect((await edit('# see [EnvyLock:OLD_KEY]')).text).toContain('stands outside a value')
    expect((await b.use('write', { file_path: 'config.js', content: 'key = "[EnvyLock:OLD_KEY]"' })).text).toContain('is a label, not the value')
    expect((await b.use(...bash('echo "A=[EnvyLock:OLD_KEY]" >> .env'))).text).toContain('is a label, not the value')
    expect(b.disk('.env')).toBe(ENV)
  })

  it('allows a label in a search, a note, and an edit of several files that puts it in the right one', async () => {
    const b = await bench()
    await b.use('read', { file_path: '.env' })
    const guard = (tool: string, args: Record<string, unknown>): string | undefined =>
      (b.ctx.envylock as unknown as { misplacedLabel(tool: string, args: unknown): string | undefined }).misplacedLabel(tool, args)
    const label = '[EnvyLock:OLD_KEY]'
    expect(guard('grep', { pattern: label, path: '.' })).toBeUndefined()
    expect(guard('spawn_agent', { prompt: `Rename ${label}`, tags: null })).toBeUndefined()
    expect(guard('patch', { operations: [{ file_path: 'a.js', content: 'x' }, { file_path: 'web/.env', content: `A=${label}` }] })).toBeUndefined()
    expect(guard('patch', { operations: [{ file_path: 'a.js', content: `A=${label}` }, { file_path: '.env', content: 'x' }] })).toContain('is a label')
    expect(guard('patch', { operations: [{ patch: `--- a/.env\n+++ b/.env\n@@ -1 +1 @@\n-A=1\n+A=${label}\n` }] })).toBeUndefined()
    expect(guard('patch', { operations: [{ patch: `*** Begin Patch\n*** Update File: a.js\n+A=${label}\n` }] })).toContain('is a label')
    expect(guard('terminal_send', { sessionId: '1', text: `echo ${label}` })).toContain('is a label')
    expect(guard('terminal_send', { sessionId: '1', text: 'echo [EnvyLock:NOPE]' })).toBeUndefined()
  })

  it('writes a value of the vault only when the user agrees and Git leaves the file out', async () => {
    const b = await bench({ '.env': 'PORT=1\n' })
    execFileSync('git', ['init', '-q', b.workspace])
    b.user.form = typing({ STRIPE_KEY: 'FAKE-stripe-1' })
    await (await b.ctx.envylock.request({
      agent: b.agent, reason: 'test', items: [{ name: 'STRIPE_KEY', label: 'Stripe', purpose: 'Test.', scope: 'workspace', hosts: [], optional: false }],
    })).outcome
    await b.use('read', { file_path: '.env' })
    const edit = (): Promise<{ failed: boolean; text: string }> =>
      b.use('edit', { file_path: '.env', old_string: 'PORT=1', new_string: 'PORT=1\nSTRIPE_KEY=[EnvyLock:STRIPE_KEY]' })
    expect((await edit()).text).toContain('Git would commit')
    b.write('.gitignore', '.env\n')
    // The scripted agent has no open turn, which a real question needs.
    vi.spyOn(b.ctx.approval, 'request').mockImplementation((request) => {
      b.user.approvals.push(request)
      return Promise.resolve(b.user.approve(request))
    })
    b.user.approve = () => 'rejected'
    expect((await edit()).text).toContain('did not allow')
    expect(b.disk('.env')).toBe('PORT=1\n')
    b.user.approve = () => 'allowed-once'
    const done = await edit()
    expect(done.failed, done.text).toBe(false)
    expect(b.disk('.env')).toBe('PORT=1\nSTRIPE_KEY=FAKE-stripe-1\n')
    expect(b.user.approvals.at(-1)).toMatchObject({ reason: 'EnvyLock: write STRIPE_KEY to .env', reasonCode: 'envylock.file', risk: 'high' })
  })
})

describe('envylock_env_check', () => {
  it('names what is wrong and how to put it right, without a value', async () => {
    const b = await bench({
      '.env': 'GROQ_API_KEY=gsk_FAKE\u200BFAKE1234\nDATABASE_URL=postgres://u:FAKE@pass1@db/x\nOPENAI_API_KEY="Bearer sk-FAKE1234567890"\n',
      '.env.example': 'RESEND_API_KEY=\n', 'web/.env.local': 'PORT=1\n', '.gitignore': '.env.local\n',
    })
    execFileSync('git', ['init', '-q', b.workspace])
    const { text } = await b.use('envylock_env_check', {})
    expect(text).toContain('Git would commit this file')
    expect(text).toContain('GROQ_API_KEY (line 1): it holds invisible characters; write [EnvyLock:GROQ_API_KEY|repaired] in place of its label to repair it')
    expect(text).toContain('characters short, so part of it is missing; only the user has the right value')
    expect(text).toContain('OPENAI_API_KEY (line 3): it starts with \\"Bearer\\"')
    expect(text).toContain('RESEND_API_KEY: the template asks for it and it is missing')
    expect(text).toContain('web/.env.local: nothing wrong')
    expect(text).not.toContain('FAKE')
  })

  it('says when there is no file', async () => {
    const b = await bench({})
    expect((await b.use('envylock_env_check', {})).text).toContain('The project has no .env file.')
  })

  it('repairs a hidden value where the agent writes the repaired label', async () => {
    const b = await bench({ '.env': 'A_KEY=FAKE\u200B12345\nDATABASE_URL=postgres://u:FAKE@pa/ss1@db/x\n' })
    await b.use('read', { file_path: '.env' })
    const done = await b.use('write', {
      file_path: '.env', content: 'A_KEY=[EnvyLock:A_KEY|repaired]\nDATABASE_URL=postgres://u:[EnvyLock:DATABASE_URL.password|repaired]@db/x\n',
    })
    expect(done.failed, done.text).toBe(false)
    expect(b.disk('.env')).toBe('A_KEY=FAKE12345\nDATABASE_URL=postgres://u:FAKE%40pa%2Fss1@db/x\n')
  })
})

describe('envylock_test', () => {
  const answering = (status: number, body: string): MockInstance<typeof fetch> =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(new Response(body, { status, headers: { 'content-type': 'application/json' } })))

  it('asks the user, then the service, and returns only what the answer says about the key', async () => {
    const b = await bench()
    const asked = vi.spyOn(b.ctx.approval, 'request').mockResolvedValue('allowed-once')
    const fetched = answering(401, '{"error":"Expired key of account FAKE-account"}')
    const { text } = await b.use('envylock_test', { name: 'OPENAI_API_KEY' })
    expect(asked.mock.calls[0]?.[0]).toMatchObject({ reason: 'EnvyLock: test OPENAI_API_KEY with api.openai.com', reasonCode: 'envylock.test', risk: 'high' })
    expect((fetched.mock.calls[0]?.[1]?.headers as Headers).get('authorization')).toBe(`Bearer ${KEY}`)
    expect(text).toContain('expired')
    expect(text).not.toContain('FAKE')
  })

  it('sends nothing when the user refuses, and does not ask again for an approved service', async () => {
    const b = await bench()
    const asked = vi.spyOn(b.ctx.approval, 'request').mockResolvedValue('rejected')
    const fetched = answering(200, '{}')
    expect((await b.use('envylock_test', { name: 'OPENAI_API_KEY' })).failed).toBe(true)
    expect(fetched).not.toHaveBeenCalled()
    b.user.form = typing({ GROQ_API_KEY: 'FAKE-groq-1' })
    await (await b.ctx.envylock.request({
      agent: b.agent, reason: 'test', items: [
        { name: 'GROQ_API_KEY', label: 'Groq', purpose: 'Test.', scope: 'workspace', hosts: ['api.groq.com'], optional: false, problem: ' Le falta 1 carácter ' },
      ],
    })).outcome
    expect(b.user.forms.at(-1)?.items[0]?.problem).toBe('Le falta 1 carácter')
    asked.mockClear()
    expect((await b.use('envylock_test', { name: 'GROQ_API_KEY' })).text).toContain('works')
    expect(asked).not.toHaveBeenCalled()
  })

  it('tells a request that failed without the reason a platform usually gives', async () => {
    const b = await bench()
    vi.spyOn(b.ctx.approval, 'request').mockResolvedValue('allowed-once')
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error(`broken ${KEY}`))
    expect((await b.use('envylock_test', { name: 'OPENAI_API_KEY' })).text).toContain('the request to api.openai.com failed: broken [EnvyLock:OPENAI_API_KEY]')
  })

  it('does not reach a value of another project', async () => {
    const b = await bench()
    const other = await bench({ '.env': 'NPM_TOKEN=npm_FAKE12345678\n' })
    await other.use('read', { file_path: '.env' })
    expect((await b.use(...bash(`cat '${other.workspace.replaceAll('\\', '/')}/.env'`))).text).toContain('[EnvyLock:NPM_TOKEN]')
    expect((await b.use('envylock_test', { name: 'NPM_TOKEN' })).text).toContain('no value named NPM_TOKEN')
  })
})

describe('a file the host edits outside a tool call', () => {
  it('gets back its own values, and no other one, because nobody can be asked', async () => {
    const b = await bench({ '.env': `A_KEY=${KEY}\n`, 'web/.env': `B_KEY=${KEY}2\n`, 'large.env': `C_KEY=${KEY}3\n#${'x'.repeat(1024 * 1024)}\n` })
    const { fs } = b.ctx
    const own = await fs.resolve('.env')
    const other = await fs.resolve('web/.env')
    expect(await fs.readText(own)).toBe('A_KEY=[EnvyLock:A_KEY]\n')
    expect(await fs.readText(other)).toBe('B_KEY=[EnvyLock:B_KEY]\n')
    expect(await fs.readText(await fs.resolve('large.env'))).toContain('C_KEY=[EnvyLock:C_KEY]')
    await fs.writeText(own, 'RENAMED_KEY=[EnvyLock:A_KEY]\n')
    expect(b.disk('.env')).toBe(`RENAMED_KEY=${KEY}\n`)
    await expect(fs.writeText(own, 'A=[EnvyLock:B_KEY]\n')).rejects.toThrow('did not allow')
    // Copies and rollbacks work on bytes, so they keep the real content.
    expect(Buffer.from(await fs.readBytes(own, undefined, 1000)).toString()).toBe(`RENAMED_KEY=${KEY}\n`)
  })

  it('takes values from another file of the project without a question, where Git leaves the new one out', async () => {
    const b = await bench({ '.env': `A_KEY=${KEY}\n` })
    const asked = vi.spyOn(b.ctx.approval, 'request')
    await b.use('read', { file_path: '.env' })
    const done = await b.use('write', { file_path: '.env.production', content: 'A_KEY=[EnvyLock:A_KEY]\nDB_PASSWORD=[EnvyLock:A_KEY|repaired]\n' })
    expect(done.failed, done.text).toBe(false)
    expect(b.disk('.env.production')).toBe(`A_KEY=${KEY}\nDB_PASSWORD=${KEY}\n`)
    expect(asked).not.toHaveBeenCalled()
  })
})

describe('a replaced key', () => {
  it('is asked for with what is wrong with the old one', async () => {
    const b = await bench()
    b.user.form = () => ({ kind: 'declined' })
    const value = { name: 'GROQ_API_KEY', label: 'Groq', purpose: 'Test.', problem: 'Le falta 1 carácter' }
    expect((await b.use('envylock_request', { reason: 'Test.', values: [value] })).failed).toBe(false)
    await vi.waitFor(() => { expect(b.user.forms.at(-1)?.items[0]?.problem).toBe('Le falta 1 carácter') })
    await b.settled()
  })

  it('goes from the form into the file under the same name', async () => {
    const b = await bench({ '.env': `OPENAI_API_KEY=${KEY}\n`, '.gitignore': '.env\n' })
    vi.spyOn(b.ctx.approval, 'request').mockResolvedValue('allowed-once')
    await b.use('read', { file_path: '.env' })
    b.user.form = typing({ OPENAI_API_KEY: 'sk-proj-FAKEnew1234567' })
    await (await b.ctx.envylock.request({
      agent: b.agent, reason: 'test', items: [{ name: 'OPENAI_API_KEY', label: 'OpenAI', purpose: 'Test.', scope: 'workspace', hosts: [], optional: false, problem: '' }],
    })).outcome
    expect(b.user.forms.at(-1)?.items[0]).not.toHaveProperty('problem')
    expect((await b.use('read', { file_path: '.env' })).text).toContain('[EnvyLock:OPENAI_API_KEY@.env]')
    const done = await b.use('edit', { file_path: '.env', old_string: '[EnvyLock:OPENAI_API_KEY@.env]', new_string: '[EnvyLock:OPENAI_API_KEY]' })
    expect(done.failed, done.text).toBe(false)
    expect(b.disk('.env')).toBe('OPENAI_API_KEY=sk-proj-FAKEnew1234567\n')
    expect((await b.use(...bash('cat .env'))).text).not.toContain('FAKEnew')
  })
})
