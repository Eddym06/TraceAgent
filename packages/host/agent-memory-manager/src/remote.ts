/**
 * Hand-authored Client Remote contribution for the `agentMemoryManager`
 * namespace, in the exact shape `@eddym06/traceagent-typert-generator` emits
 * from a `TypertRemoteService`'s `@Remote` methods (see
 * `packages/typert/protocol/src/types.ts`: `TypertRemoteContribution`,
 * `InvocationDescriptor`, `TypertCodec`). Hand-written because
 * `pnpm run build:lib:host`'s `tsdown` pass hits a pre-existing,
 * unrelated bug in its own `workspaceManifest()` externals lookup in this
 * checkout (it also fails on untouched packages such as
 * `@eddym06/traceagent-api-gateway`); regenerating this file once that upstream
 * issue is fixed should reproduce it byte-for-byte from `src/index.ts`. Pure
 * data (descriptors and zod schemas some other package's Remote assembly
 * imports and mounts) — nothing here calls it in this package's own tests.
 * @module @eddym06/traceagent-host-agent-memory-manager/remote
 */
/* v8 ignore file -- generated-shape data module; see the file doc comment. */

import { z } from 'zod'
import type { RemoteResult, TypertRemoteContribution } from '@eddym06/traceagent-typert-protocol'
import type {
  AgentMemoryEntryRow, AgentMemoryForgetInput, AgentMemoryForgetResult,
  AgentMemoryRememberInput, AgentMemoryRememberResult, AgentMemoryWorkspaceInput, AgentMemoryWorkspaceRow,
} from './types.ts'

const entrySchema = z.object({
  id: z.string(),
  text: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
})

const workspaceRowSchema = z.object({
  id: z.string(),
  title: z.string(),
})

const workspaceInputSchema = z.object({
  workspaceId: z.string(),
})

const rememberInputSchema = z.object({
  workspaceId: z.string(),
  text: z.string(),
  id: z.string().optional(),
})

const forgetInputSchema = z.object({
  workspaceId: z.string(),
  id: z.string(),
})

const rememberResultSchema = z.union([
  z.object({ ok: z.literal(true), entry: entrySchema }),
  z.object({ ok: z.literal(false), error: z.string() }),
])

const forgetResultSchema = z.object({
  deleted: z.boolean(),
})

declare module '@eddym06/traceagent-typert-protocol' {
  interface TypertRemoteNamespace$6167656e744d656d6f72794d616e61676572 {
    listWorkspaces: () => Promise<RemoteResult<AgentMemoryWorkspaceRow[]>>
    listEntries: (input: AgentMemoryWorkspaceInput) => Promise<RemoteResult<AgentMemoryEntryRow[]>>
    rememberEntry: (input: AgentMemoryRememberInput) => Promise<RemoteResult<AgentMemoryRememberResult>>
    forgetEntry: (input: AgentMemoryForgetInput) => Promise<RemoteResult<AgentMemoryForgetResult>>
  }
  interface TypertRemoteMap {
    'agentMemoryManager/listWorkspaces': () => Promise<RemoteResult<AgentMemoryWorkspaceRow[]>>
    'agentMemoryManager/listEntries': (input: AgentMemoryWorkspaceInput) => Promise<RemoteResult<AgentMemoryEntryRow[]>>
    'agentMemoryManager/rememberEntry': (input: AgentMemoryRememberInput) => Promise<RemoteResult<AgentMemoryRememberResult>>
    'agentMemoryManager/forgetEntry': (input: AgentMemoryForgetInput) => Promise<RemoteResult<AgentMemoryForgetResult>>
  }
  interface TypertRemoteNamespaceMap {
    'agentMemoryManager': TypertRemoteNamespace$6167656e744d656d6f72794d616e61676572
  }
}

/** Typert contribution for the agent memory manager's remote calls. */
export const TYPERT_REMOTE: TypertRemoteContribution = {
  package: '@eddym06/traceagent-host-agent-memory-manager',
  descriptors: [
    {
      id: '@eddym06/traceagent-host-agent-memory-manager#agentMemoryManager/listWorkspaces',
      service: 'agentMemoryManager',
      namespace: 'agentMemoryManager',
      method: 'listWorkspaces',
      invocation: { kind: 'direct' },
      parameters: [],
      result: {
        mode: 'strict',
        typeSymbol: '@eddym06/traceagent-host-agent-memory-manager/types#AgentMemoryWorkspaceRow[]',
        schema: z.array(workspaceRowSchema),
      },
      sourceLocation: { file: 'packages/host/agent-memory-manager/src/index.ts', line: 50, column: 3 },
    },
    {
      id: '@eddym06/traceagent-host-agent-memory-manager#agentMemoryManager/listEntries',
      service: 'agentMemoryManager',
      namespace: 'agentMemoryManager',
      method: 'listEntries',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'input',
          wire: 'input',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: '@eddym06/traceagent-host-agent-memory-manager/types#AgentMemoryWorkspaceInput',
            schema: workspaceInputSchema,
          },
        },
      ],
      result: {
        mode: 'strict',
        typeSymbol: '@eddym06/traceagent-host-agent-memory-manager/types#AgentMemoryEntryRow[]',
        schema: z.array(entrySchema),
      },
      sourceLocation: { file: 'packages/host/agent-memory-manager/src/index.ts', line: 60, column: 3 },
    },
    {
      id: '@eddym06/traceagent-host-agent-memory-manager#agentMemoryManager/rememberEntry',
      service: 'agentMemoryManager',
      namespace: 'agentMemoryManager',
      method: 'rememberEntry',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'input',
          wire: 'input',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: '@eddym06/traceagent-host-agent-memory-manager/types#AgentMemoryRememberInput',
            schema: rememberInputSchema,
          },
        },
      ],
      result: {
        mode: 'strict',
        typeSymbol: '@eddym06/traceagent-host-agent-memory-manager/types#AgentMemoryRememberResult',
        schema: rememberResultSchema,
      },
      sourceLocation: { file: 'packages/host/agent-memory-manager/src/index.ts', line: 71, column: 3 },
    },
    {
      id: '@eddym06/traceagent-host-agent-memory-manager#agentMemoryManager/forgetEntry',
      service: 'agentMemoryManager',
      namespace: 'agentMemoryManager',
      method: 'forgetEntry',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'input',
          wire: 'input',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: '@eddym06/traceagent-host-agent-memory-manager/types#AgentMemoryForgetInput',
            schema: forgetInputSchema,
          },
        },
      ],
      result: {
        mode: 'strict',
        typeSymbol: '@eddym06/traceagent-host-agent-memory-manager/types#AgentMemoryForgetResult',
        schema: forgetResultSchema,
      },
      sourceLocation: { file: 'packages/host/agent-memory-manager/src/index.ts', line: 93, column: 3 },
    },
  ],
}

export default TYPERT_REMOTE
