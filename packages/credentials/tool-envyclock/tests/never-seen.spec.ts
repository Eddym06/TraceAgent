/** The promise of the feature, checked over the whole loop: a stored value reaches neither the model nor the session log. */

import { createServer } from 'node:http'
import type { IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { JobId } from '@eddym06/traceagent-jobs'
import { textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { mountHarness, typing } from './harness.ts'
import type { Harness } from './harness.ts'

/** A made-up value with the characters that quoting and encoding change. */
const SECRET = 'fake-Key/9+zQ"x&y 2026ñ'

const open: { dispose(): Promise<void> }[] = []

afterEach(async () => {
  for (const item of open.splice(0)) await item.dispose()
})

function spellings(value: string): string[] {
  const bytes = Buffer.from(value, 'utf8')
  return [
    value, JSON.stringify(value).slice(1, -1), encodeURIComponent(value),
    bytes.toString('base64'), bytes.toString('base64url'), bytes.toString('hex'),
  ]
}

/** Every place the harness hands text to the model or keeps it, searched for the value in any common spelling. */
function expectNeverSeen(harness: Harness, value: string): void {
  const requests = JSON.stringify(harness.adapter.requests.map(({ signal: _signal, ...request }) => request))
  const log = JSON.stringify(harness.agent.session.snapshotEvents())
  const memory = JSON.stringify(harness.ctx.get('agentMemory')?.list('') ?? [])
  for (const spelling of spellings(value).flatMap(text => [text, JSON.stringify(text).slice(1, -1)])) {
    expect(requests).not.toContain(spelling)
    expect(log).not.toContain(spelling)
    expect(memory).not.toContain(spelling)
  }
}

const ASK = {
  reason: 'I will call the test service.',
  values: [{ name: 'TEST_KEY', label: 'Test key', purpose: 'Opens the test service.' }],
}

describe('a stored value over a whole session', () => {
  it('reaches a command and stays out of the model and the log, however the command prints it', async () => {
    const printEverything = [
      'printf \'%s\\n\' "$TEST_KEY"',
      'printf \'%s\' "$TEST_KEY" | base64 -w0; echo',
      'printf \'user:%s\' "$TEST_KEY" | base64 -w0; echo',
      'printf \'%s\' "$TEST_KEY" | od -An -v -tx1 | tr -d \' \\n\'; echo',
      'printf \'%s\\n\' "$TEST_KEY" >&2',
      'printf \'%s\' "$TEST_KEY" > copied.txt',
      'printf \'%s\' "$TEST_KEY" | wc -c',
      'exit 3',
    ].join('\n')
    const harness = await mountHarness([
      toolCallResponse('c1', 'envyclock_request', ASK),
      toolCallResponse('c2', 'envyclock_run', { command: printEverything, description: 'Print the key in every way', values: ['TEST_KEY', 'TEST_KEY'] }),
      toolCallResponse('c3', 'bash', { command: 'cat copied.txt; echo; echo "own env: [$TEST_KEY]"', description: 'Read the copy' }),
      textResponse('done'),
    ])
    open.push(harness)
    harness.user.form = typing({ TEST_KEY: SECRET })

    await harness.say('use the service')

    expect(readFileSync(join(harness.workspace, 'copied.txt'), 'utf8')).toBe(SECRET)
    const run = harness.result('envyclock_run')
    expect(run.match(/\[EnvyClock:TEST_KEY\]/g)?.length).toBeGreaterThanOrEqual(5)
    expect(run).toContain(String(Buffer.byteLength(SECRET)))
    expect(run).toContain('[exit code: 3]')
    // A later plain command has no access to the variable, and reading the copy back is masked too.
    expect(harness.result('bash')).toContain('own env: []')
    expect(harness.result('bash')).toContain('[EnvyClock:TEST_KEY]')
    expect(harness.user.approvals.map(request => request.reason)).toEqual(['EnvyClock: use TEST_KEY in a command'])
    expectNeverSeen(harness, SECRET)
  })

  it('stays hidden in the output and the notice of a background job', async () => {
    const harness = await mountHarness([
      toolCallResponse('c1', 'envyclock_request', ASK),
      toolCallResponse('c2', 'envyclock_run', {
        command: 'echo "ready $TEST_KEY"; sleep 0.2; echo "bye $TEST_KEY"', description: 'Run in the background', values: ['TEST_KEY'], run_in_background: true,
      }),
      () => toolCallResponse('c3', 'job_output', { job_id: 'bash-1', wait: true }),
      textResponse('done'),
      textResponse('noted'),
      textResponse('noted'),
    ])
    open.push(harness)
    harness.user.form = typing({ TEST_KEY: SECRET }, 'allow')

    await harness.say('start it')
    await new Promise(resolve => setTimeout(resolve, 500))
    await harness.agent.whenIdle()

    expect(harness.result('envyclock_run')).toContain('bash-1')
    expect(harness.result('job_output')).toContain('bye [EnvyClock:TEST_KEY]')
    expect(harness.user.approvals).toEqual([])
    expectNeverSeen(harness, SECRET)
  })

  it('stays hidden in the background tasks tab, also when the program prints it in two pieces', async () => {
    const harness = await mountHarness([
      toolCallResponse('c1', 'envyclock_request', ASK),
      toolCallResponse('c2', 'envyclock_run', {
        // The first piece waits for a file, so the tab reads the output between the two.
        command: 'printf "key %s" "${TEST_KEY:0:9}"; echo warning >&2; while [ ! -f go ]; do sleep 0.05; done; printf "%s end" "${TEST_KEY:9}"; echo; echo "again $TEST_KEY"',
        description: 'Print it in two pieces', values: ['TEST_KEY'], run_in_background: true,
      }),
      textResponse('started'), textResponse('noted'), textResponse('noted'),
    ])
    open.push(harness)
    harness.user.form = typing({ TEST_KEY: SECRET }, 'allow')
    await harness.say('start it')

    const { ctx, agent } = harness
    const id = ctx.jobs.list(agent)[0]?.id as JobId
    const printed = (): string => ctx.jobs.peek(id, agent).text
    // What the session gateway sends to the tab.
    const tab = (): string => ctx.sessions.filteredText(printed())
    await vi.waitFor(() => { expect(printed()).toContain('warning') })
    writeFileSync(join(harness.workspace, 'go'), '')
    await vi.waitFor(() => { expect(printed()).toContain('again') })

    expect(printed()).toContain(SECRET)
    // The job's text holds the pieces apart, with the warning between them.
    expect(printed()).toMatch(new RegExp(`key ${SECRET.slice(0, 9)}\\s*\\[stderr\\]\\nwarning\\n`))
    expect(printed()).toContain(`${SECRET.slice(9)} end`)
    for (const piece of [SECRET, SECRET.slice(0, 9), SECRET.slice(9)]) expect(tab()).not.toContain(piece)
    expect(tab().match(/\[EnvyClock:TEST_KEY\]/g)).toHaveLength(3)
    await ctx.jobs.wait(id, 5_000, agent)
    await agent.whenIdle()
  })

  it('goes to an approved host, and an answer that echoes it is masked', async () => {
    const seen: { url: string | undefined; headers: IncomingMessage['headers']; body: string }[] = []
    const server = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        seen.push({ url: request.url, headers: request.headers, body })
        response.setHeader('content-type', 'application/json')
        response.setHeader('set-cookie', 'session=abc')
        response.end(JSON.stringify({ url: request.url, headers: request.headers, body }))
      })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    open.push({ dispose: () => new Promise(resolve => server.close(() => { resolve() })) })
    const host = `127.0.0.1:${String((server.address() as AddressInfo).port)}`
    const plain = 'fake-token-0123456789'
    const harness = await mountHarness([
      toolCallResponse('c1', 'envyclock_request', {
        ...ASK,
        values: [
          { ...ASK.values[0], hosts: [host] },
          { name: 'PLAIN_TOKEN', label: 'Token', purpose: 'Header token.', hosts: [host] },
        ],
      }),
      toolCallResponse('c2', 'envyclock_http', {
        method: 'POST',
        url: `http://${host}/v1/<<TEST_KEY>>?key=<<TEST_KEY>>`,
        headers: [{ name: 'X-Token', value: 'Bearer <<PLAIN_TOKEN>>' }, { name: 'Content-Type', value: 'application/json' }],
        body: '{"key":"<<TEST_KEY>>"}',
        basic_auth: { username: 'me', password: '<<PLAIN_TOKEN>>' },
      }),
      textResponse('done'),
    ])
    open.push(harness)
    harness.user.form = typing({ TEST_KEY: SECRET, PLAIN_TOKEN: plain })

    await harness.say('call it')

    expect(seen).toHaveLength(1)
    expect(seen[0]?.url).toBe(`/v1/${encodeURIComponent(SECRET)}?key=${encodeURIComponent(SECRET)}`)
    expect(seen[0]?.headers['x-token']).toBe(`Bearer ${plain}`)
    expect(seen[0]?.headers.authorization).toBe(`Basic ${Buffer.from(`me:${plain}`).toString('base64')}`)
    expect(JSON.parse(seen[0]?.body ?? '')).toEqual({ key: SECRET })
    const answer = harness.result('envyclock_http')
    expect(answer).toContain('HTTP 200')
    expect(answer).toContain('[EnvyClock:TEST_KEY]')
    expect(answer).not.toContain('session=abc')
    expect(harness.user.approvals).toEqual([])
    expectNeverSeen(harness, SECRET)
    expectNeverSeen(harness, plain)
  })

  it('is masked when the user pastes it in the chat after storing it', async () => {
    const harness = await mountHarness([
      toolCallResponse('c1', 'envyclock_request', ASK), textResponse('saved'), textResponse('ok'),
    ])
    open.push(harness)
    harness.user.form = typing({ TEST_KEY: SECRET })
    await harness.say('store it')
    await harness.say(`it was ${SECRET}, right?`)
    expect(JSON.stringify(harness.adapter.requests.at(-1)?.messages)).toContain('it was [EnvyClock:TEST_KEY], right?')
    expectNeverSeen(harness, SECRET)
  })

  it('is not protected from a command that disguises it, which is why commands ask first', async () => {
    const harness = await mountHarness([
      toolCallResponse('c1', 'envyclock_request', ASK),
      toolCallResponse('c2', 'envyclock_run', { command: 'printf \'%s\' "$TEST_KEY" | tr a-z A-Z', description: 'Upper-case it', values: ['TEST_KEY'] }),
      textResponse('done'),
    ])
    open.push(harness)
    harness.user.form = typing({ TEST_KEY: 'fake-plain-value' })
    await harness.say('upper-case it')
    expect(harness.user.approvals).toHaveLength(1)
    expect(harness.result('envyclock_run')).toContain('FAKE-PLAIN-VALUE')
  })
})
