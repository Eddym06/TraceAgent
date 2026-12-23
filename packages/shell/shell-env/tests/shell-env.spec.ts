/**
 * Registry tests for `@eddym06/traceagent-shell-env`: built-in facts, contributor
 * ownership and validation, collection ordering, effect-scoped disposal, and
 * the explicit disposer contract.
 */

import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import type { Agent } from '@eddym06/traceagent-agent'
import { SESSION_FORMAT_VERSION } from '@eddym06/traceagent-session'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import { ShellEnvRegistry } from '@eddym06/traceagent-shell-env'
import * as BashEnvPlugin from '@eddym06/traceagent-shell-env'

const testToolSignal = new AbortController().signal

afterEach(() => vi.unstubAllEnvs())

function execution(sessionId?: string): ToolExecution {
  return {
    signal: testToolSignal,
    token: Symbol('bash-env-test') as ToolExecution['token'],
    callId: ToolCallId('bash-env-call'),
    rootCallId: ToolCallId('bash-env-call'),
    name: 'bash',
    arguments: { command: 'true' },
    ...(sessionId === undefined
      ? {}
      : {
        agent: {
          session: {
            header: { version: SESSION_FORMAT_VERSION, id: sessionId, createdAt: 0, isSeeded: false },
          },
        } as unknown as Agent,
      }),
  }
}

describe('ShellEnvRegistry', () => {
  it('collects unconditional shell facts and the current agent session id', () => {
    const ctx = new Context()
    const registry = new ShellEnvRegistry(ctx, { taHome: './test-ta-home' })

    expect(registry.collect(execution())).toEqual({
      TA_HOME: resolve('./test-ta-home'),
      TA_SHELL: '1',
    })
    expect(registry.collect(execution('session-a'))).toEqual({
      TA_HOME: resolve('./test-ta-home'),
      TA_SESSION_ID: 'session-a',
      TA_SHELL: '1',
    })
  })

  it('resolves TA_HOME from the ambient override or the user-home default', () => {
    vi.stubEnv('TA_HOME', './ambient-ta-home')
    const fromEnvironment = new ShellEnvRegistry(new Context())
    expect(fromEnvironment.collect(execution()).TA_HOME).toBe(resolve('./ambient-ta-home'))

    vi.stubEnv('TA_HOME', undefined)
    const fromDefault = new ShellEnvRegistry(new Context())
    expect(fromDefault.collect(execution()).TA_HOME).toBe(join(homedir(), '.ta'))
  })

  it('collects declared contributor variables and omits unavailable values', () => {
    const ctx = new Context()
    const registry = new ShellEnvRegistry(ctx, { taHome: './test-ta-home' })
    registry.register({
      name: 'optional-session-fact',
      variables: {
        TA_SESSION_OPTIONAL: { description: 'Optional session-scoped test fact.' },
      },
      resolve: exec => exec.agent === undefined ? {} : { TA_SESSION_OPTIONAL: exec.agent.session.header.id },
    })
    registry.register({
      name: 'always-available-fact',
      variables: {
        TA_ALWAYS_AVAILABLE: { description: 'Always-available test fact.' },
      },
      resolve: () => ({ TA_ALWAYS_AVAILABLE: 'yes' }),
    })

    expect(registry.collect(execution())).not.toHaveProperty('TA_SESSION_OPTIONAL')
    expect(registry.collect(execution()).TA_ALWAYS_AVAILABLE).toBe('yes')
    expect(registry.collect(execution('session-b')).TA_SESSION_OPTIONAL).toBe('session-b')
    expect(registry.list()).toEqual([
      {
        contributor: 'always-available-fact',
        description: 'Always-available test fact.',
        key: 'TA_ALWAYS_AVAILABLE',
      },
      {
        contributor: 'optional-session-fact',
        description: 'Optional session-scoped test fact.',
        key: 'TA_SESSION_OPTIONAL',
      },
    ])
  })

  it('rejects duplicate variable ownership at registration time', () => {
    const ctx = new Context()
    const registry = new ShellEnvRegistry(ctx, { taHome: './test-ta-home' })
    registry.register({
      name: 'first',
      variables: { TA_SHARED: { description: 'First owner.' } },
      resolve: () => ({ TA_SHARED: 'first' }),
    })

    expect(() => registry.register({
      name: 'second',
      variables: { TA_SHARED: { description: 'Second owner.' } },
      resolve: () => ({ TA_SHARED: 'second' }),
    })).toThrow(/TA_SHARED.*first.*second|TA_SHARED.*second.*first/)
  })

  it('rejects duplicate contributor names and malformed declarations', () => {
    const registry = new ShellEnvRegistry(new Context(), { taHome: './test-ta-home' })
    registry.register({
      name: 'declared',
      variables: { TA_DECLARED: { description: 'Declared fact.' } },
      resolve: () => ({}),
    })

    expect(() => registry.register({
      name: 'declared',
      variables: { TA_ANOTHER: { description: 'Another fact.' } },
      resolve: () => ({}),
    })).toThrow(/already registered/)
    expect(() => registry.register({
      name: ' ',
      variables: { TA_BLANK_NAME: { description: 'Blank owner.' } },
      resolve: () => ({}),
    })).toThrow(/name must be non-empty/)
    expect(() => registry.register({
      name: 'invalid-key',
      variables: { ta_invalid: { description: 'Invalid key.' } } as unknown as Record<'TA_INVALID', { description: string }>,
      resolve: () => ({}),
    })).toThrow(/invalid key/)
    expect(() => registry.register({
      name: 'reserved-key',
      variables: { TA_HOME: { description: 'Reserved key.' } },
      resolve: () => ({}),
    })).toThrow(/reserved key/)
    expect(() => registry.register({
      name: 'blank-description',
      variables: { TA_BLANK_DESCRIPTION: { description: ' ' } },
      resolve: () => ({}),
    })).toThrow(/must describe/)
  })

  it('rejects undeclared variables returned by a contributor', () => {
    const ctx = new Context()
    const registry = new ShellEnvRegistry(ctx, { taHome: './test-ta-home' })
    registry.register({
      name: 'drifted-provider',
      variables: { TA_DECLARED: { description: 'Declared fact.' } },
      resolve: () => ({ TA_UNDECLARED: 'bad' }),
    })

    expect(() => registry.collect(execution())).toThrow(/drifted-provider.*TA_UNDECLARED/)
  })

  it('rejects non-string values returned by a contributor', () => {
    const registry = new ShellEnvRegistry(new Context(), { taHome: './test-ta-home' })
    registry.register({
      name: 'wrong-value-type',
      variables: { TA_STRING: { description: 'String fact.' } },
      resolve: () => ({ TA_STRING: 42 }) as unknown as Record<'TA_STRING', string>,
    })

    expect(() => registry.collect(execution())).toThrow(/wrong-value-type.*non-string.*TA_STRING/)
  })

  it('removes an effect-scoped contributor when its plugin is disposed', async () => {
    const ctx = new Context()
    const registry = new ShellEnvRegistry(ctx, { taHome: './test-ta-home' })
    const fiber = await ctx.plugin({
      inject: ['shellEnv'],
      apply(inner: Context) {
        inner.shellEnv.register({
          name: 'temporary',
          variables: { TA_TEMPORARY: { description: 'Temporary fact.' } },
          resolve: () => ({ TA_TEMPORARY: 'present' }),
        })
      },
    })

    expect(registry.collect(execution()).TA_TEMPORARY).toBe('present')
    await fiber.dispose()
    expect(registry.collect(execution())).not.toHaveProperty('TA_TEMPORARY')
  })

  it('returns an explicit contributor disposer', () => {
    const registry = new ShellEnvRegistry(new Context(), { taHome: './test-ta-home' })
    const dispose = registry.register({
      name: 'explicit-disposal',
      variables: { TA_EXPLICIT_DISPOSAL: { description: 'Explicitly disposed fact.' } },
      resolve: () => ({ TA_EXPLICIT_DISPOSAL: 'present' }),
    })

    expect(registry.collect(execution()).TA_EXPLICIT_DISPOSAL).toBe('present')
    dispose()
    expect(registry.collect(execution())).not.toHaveProperty('TA_EXPLICIT_DISPOSAL')
  })

  it('lends variables to the calls one execution dispatches, until the loan ends', () => {
    const registry = new ShellEnvRegistry(new Context(), { taHome: './test-ta-home' })
    const caller = execution()
    const child = { ...execution(), parent: caller.token }
    const end = registry.lend(caller, { API_KEY: 'fake' })
    expect(registry.lentTo(child)).toEqual({ API_KEY: 'fake' })
    expect(registry.lentTo(caller)).toBeUndefined()
    expect(registry.lentTo({ ...execution(), parent: execution().token })).toBeUndefined()
    // A loan is not a contributed variable, so nothing that lists or collects those sees it.
    expect(registry.collect(child)).not.toHaveProperty('API_KEY')
    end()
    expect(registry.lentTo(child)).toBeUndefined()
  })

  it('the plugin registers the service with no contributors on load', async () => {
    const ctx = new Context()
    await ctx.plugin(BashEnvPlugin)
    expect(ctx.shellEnv).toBeInstanceOf(ShellEnvRegistry)
    expect(ctx.shellEnv.list()).toEqual([])
  })
})
