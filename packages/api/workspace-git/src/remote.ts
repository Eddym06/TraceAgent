/**
 * Hand-authored Client Remote contribution for the `workspaceGit` namespace, in
 * the exact shape `@eddym06/traceagent-typert-generator` emits from a
 * `TypertRemoteService`'s `@Remote` methods (see
 * `packages/api/workspace-files/lib/typert.remote-client.js` for the reference
 * output this mirrors, including the `workspaceFileScope` lookup parameter).
 *
 * Source-mode tests import these descriptors and schemas. Published builds
 * generate `lib/typert.remote-client.js` from the service's decorated methods;
 * both paths are exercised through the assembled Remote.
 * @module @eddym06/traceagent-api-workspace-git/remote
 */
/* v8 ignore file -- generated-shape data module; see the file doc comment. */

import { z } from 'zod'
import type { RemoteResult, TypertRemoteContribution } from '@eddym06/traceagent-typert-protocol'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type {
  WorkspaceGitApplyOp, WorkspaceGitBackups, WorkspaceGitBranch, WorkspaceGitRestore, WorkspaceGitCommit, WorkspaceGitDiff,
  WorkspaceGitStatus, WorkspaceGitSync, WorkspaceGitSyncDirection,
  WorkspaceGitHistory, WorkspaceGitCommitDetails, WorkspaceSessionStatus,
} from './types.ts'

// The SessionId wire schema the shared `workspaceFileScope` lookup carries, as
// the generated workspaceFiles contribution spells it.
const sessionIdSchema = z.intersection(z.string(), z.unknown())

const entrySchema = z.object({
  path: z.string().readonly(),
  kind: z.union([
    z.literal('added'), z.literal('modified'), z.literal('deleted'),
    z.literal('renamed'), z.literal('untracked'), z.literal('conflicted'),
  ]).readonly(),
  staged: z.boolean().readonly(),
  index: z.string().readonly(),
  worktree: z.string().readonly(),
  from: z.string().readonly().optional(),
})

const statusResultSchema = z.object({
  available: z.boolean().readonly(),
  root: z.string().readonly().optional(),
  entries: z.array(entrySchema).readonly(),
  truncated: z.boolean().readonly(),
})

const diffResultSchema = z.object({
  available: z.boolean().readonly(),
  path: z.string().readonly(),
  kind: z.union([z.literal('text'), z.literal('binary'), z.literal('added'), z.literal('unchanged')]).readonly(),
  patch: z.string().readonly(),
  added: z.number().readonly(),
  removed: z.number().readonly(),
  truncated: z.boolean().readonly(),
})

const applyOpSchema = z.union([z.literal('stage'), z.literal('unstage'), z.literal('discard')])
const pathsSchema = z.array(z.string())
const syncDirectionSchema = z.union([z.literal('push'), z.literal('pull')])

const commitResultSchema = z.object({
  hash: z.string().readonly(),
  summary: z.string().readonly(),
})

const syncResultSchema = z.object({
  summary: z.string().readonly(),
})

const branchResultSchema = z.object({
  available: z.boolean().readonly(),
  name: z.string().readonly().optional(),
  upstream: z.string().readonly().optional(),
  ahead: z.number().readonly(),
  behind: z.number().readonly(),
})

const backupsResultSchema = z.object({
  available: z.boolean().readonly(),
  entries: z.array(z.object({ ref: z.string().readonly(), takenAt: z.string().readonly(), files: z.number().readonly() })).readonly(),
})
const restoreResultSchema = z.object({ directory: z.string().readonly(), files: z.number().readonly() })

const historyResultSchema = z.object({
  available: z.boolean().readonly(),
  entries: z.array(z.object({
    hash: z.string().readonly(), parents: z.array(z.string()).readonly(),
    author: z.string().readonly(), email: z.string().readonly(), date: z.string().readonly(),
    refs: z.array(z.string()).readonly(), subject: z.string().readonly(),
  })).readonly(),
  nextOffset: z.number().readonly().optional(),
})
const detailsResultSchema = z.object({
  hash: z.string().readonly(), message: z.string().readonly(),
  files: z.array(z.object({ path: z.string().readonly(), status: z.string().readonly() })).readonly(),
  truncated: z.boolean().readonly(),
})

const sessionChangeSchema = z.object({
  path: z.string().readonly(),
  kind: z.union([
    z.literal('added'), z.literal('modified'), z.literal('deleted'),
    z.literal('renamed'), z.literal('untracked'), z.literal('conflicted'),
  ]).readonly(),
  from: z.string().readonly().optional(),
  linesAdded: z.number().readonly().optional(),
  linesRemoved: z.number().readonly().optional(),
})

const sessionStatusResultSchema = z.object({
  available: z.boolean().readonly(),
  root: z.string().readonly().optional(),
  entries: z.array(sessionChangeSchema).readonly(),
  truncated: z.boolean().readonly(),
})

declare module '@eddym06/traceagent-typert-protocol' {
  interface TypertRemoteNamespace$776f726b7370616365476974 {
    history: (workspaceFileScopeId: SessionId, offset: number, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitHistory>>
    commitDetails: (workspaceFileScopeId: SessionId, hash: string, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitCommitDetails>>
    status: (workspaceFileScopeId: SessionId, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitStatus>>
    sessionStatus: (workspaceFileScopeId: SessionId, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceSessionStatus>>
    sessionDiff: (workspaceFileScopeId: SessionId, path: string, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitDiff>>
    diff: (workspaceFileScopeId: SessionId, path: string, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitDiff>>
    apply: (
      workspaceFileScopeId: SessionId, op: WorkspaceGitApplyOp, paths: readonly string[], signal?: AbortSignal,
    ) => Promise<RemoteResult<WorkspaceGitStatus>>
    commit: (workspaceFileScopeId: SessionId, message: string, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitCommit>>
    sync: (
      workspaceFileScopeId: SessionId, direction: WorkspaceGitSyncDirection, signal?: AbortSignal,
    ) => Promise<RemoteResult<WorkspaceGitSync>>
    branch: (workspaceFileScopeId: SessionId, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitBranch>>
    backups: (workspaceFileScopeId: SessionId, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitBackups>>
    restoreBackup: (workspaceFileScopeId: SessionId, ref: string, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitRestore>>
  }
  interface TypertRemoteMap {
    'workspaceGit/history': (workspaceFileScopeId: SessionId, offset: number, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitHistory>>
    'workspaceGit/commitDetails': (workspaceFileScopeId: SessionId, hash: string, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitCommitDetails>>
    'workspaceGit/status': (workspaceFileScopeId: SessionId, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitStatus>>
    'workspaceGit/sessionStatus': (workspaceFileScopeId: SessionId, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceSessionStatus>>
    'workspaceGit/sessionDiff': (workspaceFileScopeId: SessionId, path: string, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitDiff>>
    'workspaceGit/diff': (workspaceFileScopeId: SessionId, path: string, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitDiff>>
    'workspaceGit/apply': (workspaceFileScopeId: SessionId, op: WorkspaceGitApplyOp, paths: readonly string[], signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitStatus>>
    'workspaceGit/commit': (workspaceFileScopeId: SessionId, message: string, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitCommit>>
    'workspaceGit/sync': (workspaceFileScopeId: SessionId, direction: WorkspaceGitSyncDirection, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitSync>>
    'workspaceGit/branch': (workspaceFileScopeId: SessionId, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitBranch>>
    'workspaceGit/backups': (workspaceFileScopeId: SessionId, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitBackups>>
    'workspaceGit/restoreBackup': (workspaceFileScopeId: SessionId, ref: string, signal?: AbortSignal) => Promise<RemoteResult<WorkspaceGitRestore>>
  }
  interface TypertRemoteNamespaceMap {
    'workspaceGit': TypertRemoteNamespace$776f726b7370616365476974
  }
}

/** The `workspaceGit` namespace's Client Remote descriptors, schemas, and codecs. */
export const TYPERT_REMOTE: TypertRemoteContribution = {
  package: '@eddym06/traceagent-api-workspace-git',
  descriptors: [
    ...([
      { method: 'history', argument: 'offset', schema: z.number().int().nonnegative(), result: historyResultSchema, type: 'WorkspaceGitHistory' },
      { method: 'commitDetails', argument: 'hash', schema: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i), result: detailsResultSchema, type: 'WorkspaceGitCommitDetails' },
    ] as const).map(entry => ({
      id: `@eddym06/traceagent-api-workspace-git#workspaceGit/${entry.method}`,
      service: 'workspaceGit', namespace: 'workspaceGit', method: entry.method,
      invocation: { kind: 'direct' as const },
      parameters: [
        { name: 'workspaceFileScope', wire: 'workspaceFileScopeId', source: 'lookup' as const,
          lookup: 'workspaceFileScope', codec: { mode: 'strict' as const, typeSymbol: '@eddym06/traceagent-session/types#SessionId', schema: sessionIdSchema } },
        { name: entry.argument, wire: entry.argument, source: 'json' as const,
          codec: { mode: 'strict' as const, typeSymbol: `@eddym06/traceagent-api-workspace-git#workspaceGit/${entry.method}:${entry.argument}`, schema: entry.schema } },
      ],
      cancellation: { parameter: 'signal' as const },
      result: { mode: 'strict' as const, typeSymbol: `@eddym06/traceagent-api-workspace-git/types#${entry.type}`, schema: entry.result },
      sourceLocation: { file: 'packages/api/workspace-git/src/index.ts', line: 220, column: 3 },
    })),
    {
      id: '@eddym06/traceagent-api-workspace-git#workspaceGit/status',
      service: 'workspaceGit',
      namespace: 'workspaceGit',
      method: 'status',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'workspaceFileScope',
          wire: 'workspaceFileScopeId',
          source: 'lookup',
          lookup: 'workspaceFileScope',
          codec: {
            mode: 'strict',
            typeSymbol: '@eddym06/traceagent-session/types#SessionId',
            schema: sessionIdSchema,
          },
        },
      ],
      cancellation: { parameter: 'signal' },
      result: {
        mode: 'strict',
        typeSymbol: '@eddym06/traceagent-api-workspace-git/types#WorkspaceGitStatus',
        schema: statusResultSchema,
      },
      sourceLocation: { file: 'packages/api/workspace-git/src/index.ts', line: 152, column: 3 },
    },
    {
      id: '@eddym06/traceagent-api-workspace-git#workspaceGit/diff',
      service: 'workspaceGit',
      namespace: 'workspaceGit',
      method: 'diff',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'workspaceFileScope',
          wire: 'workspaceFileScopeId',
          source: 'lookup',
          lookup: 'workspaceFileScope',
          codec: {
            mode: 'strict',
            typeSymbol: '@eddym06/traceagent-session/types#SessionId',
            schema: sessionIdSchema,
          },
        },
        {
          name: 'path',
          wire: 'path',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: '@eddym06/traceagent-api-workspace-git#workspaceGit/diff:path',
            schema: z.string(),
          },
        },
      ],
      cancellation: { parameter: 'signal' },
      result: {
        mode: 'strict',
        typeSymbol: '@eddym06/traceagent-api-workspace-git/types#WorkspaceGitDiff',
        schema: diffResultSchema,
      },
      sourceLocation: { file: 'packages/api/workspace-git/src/index.ts', line: 178, column: 3 },
    },
    {
      id: '@eddym06/traceagent-api-workspace-git#workspaceGit/apply',
      service: 'workspaceGit',
      namespace: 'workspaceGit',
      method: 'apply',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'workspaceFileScope',
          wire: 'workspaceFileScopeId',
          source: 'lookup',
          lookup: 'workspaceFileScope',
          codec: { mode: 'strict', typeSymbol: '@eddym06/traceagent-session/types#SessionId', schema: sessionIdSchema },
        },
        {
          name: 'op',
          wire: 'op',
          source: 'json',
          codec: { mode: 'strict', typeSymbol: '@eddym06/traceagent-api-workspace-git/types#WorkspaceGitApplyOp', schema: applyOpSchema },
        },
        {
          name: 'paths',
          wire: 'paths',
          source: 'json',
          codec: { mode: 'strict', typeSymbol: '@eddym06/traceagent-api-workspace-git#workspaceGit/apply:paths', schema: pathsSchema },
        },
      ],
      cancellation: { parameter: 'signal' },
      result: { mode: 'strict', typeSymbol: '@eddym06/traceagent-api-workspace-git/types#WorkspaceGitStatus', schema: statusResultSchema },
      sourceLocation: { file: 'packages/api/workspace-git/src/index.ts', line: 269, column: 3 },
    },
    {
      id: '@eddym06/traceagent-api-workspace-git#workspaceGit/commit',
      service: 'workspaceGit',
      namespace: 'workspaceGit',
      method: 'commit',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'workspaceFileScope',
          wire: 'workspaceFileScopeId',
          source: 'lookup',
          lookup: 'workspaceFileScope',
          codec: { mode: 'strict', typeSymbol: '@eddym06/traceagent-session/types#SessionId', schema: sessionIdSchema },
        },
        {
          name: 'message',
          wire: 'message',
          source: 'json',
          codec: { mode: 'strict', typeSymbol: '@eddym06/traceagent-api-workspace-git#workspaceGit/commit:message', schema: z.string() },
        },
      ],
      cancellation: { parameter: 'signal' },
      result: { mode: 'strict', typeSymbol: '@eddym06/traceagent-api-workspace-git/types#WorkspaceGitCommit', schema: commitResultSchema },
      sourceLocation: { file: 'packages/api/workspace-git/src/index.ts', line: 296, column: 3 },
    },
    {
      id: '@eddym06/traceagent-api-workspace-git#workspaceGit/sync',
      service: 'workspaceGit',
      namespace: 'workspaceGit',
      method: 'sync',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'workspaceFileScope',
          wire: 'workspaceFileScopeId',
          source: 'lookup',
          lookup: 'workspaceFileScope',
          codec: { mode: 'strict', typeSymbol: '@eddym06/traceagent-session/types#SessionId', schema: sessionIdSchema },
        },
        {
          name: 'direction',
          wire: 'direction',
          source: 'json',
          codec: { mode: 'strict', typeSymbol: '@eddym06/traceagent-api-workspace-git/types#WorkspaceGitSyncDirection', schema: syncDirectionSchema },
        },
      ],
      cancellation: { parameter: 'signal' },
      result: { mode: 'strict', typeSymbol: '@eddym06/traceagent-api-workspace-git/types#WorkspaceGitSync', schema: syncResultSchema },
      sourceLocation: { file: 'packages/api/workspace-git/src/index.ts', line: 315, column: 3 },
    },
    {
      id: '@eddym06/traceagent-api-workspace-git#workspaceGit/branch',
      service: 'workspaceGit',
      namespace: 'workspaceGit',
      method: 'branch',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'workspaceFileScope',
          wire: 'workspaceFileScopeId',
          source: 'lookup',
          lookup: 'workspaceFileScope',
          codec: { mode: 'strict', typeSymbol: '@eddym06/traceagent-session/types#SessionId', schema: sessionIdSchema },
        },
      ],
      cancellation: { parameter: 'signal' },
      result: { mode: 'strict', typeSymbol: '@eddym06/traceagent-api-workspace-git/types#WorkspaceGitBranch', schema: branchResultSchema },
      sourceLocation: { file: 'packages/api/workspace-git/src/index.ts', line: 331, column: 3 },
    },
    {
      id: '@eddym06/traceagent-api-workspace-git#workspaceGit/sessionStatus',
      service: 'workspaceGit',
      namespace: 'workspaceGit',
      method: 'sessionStatus',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'workspaceFileScope',
          wire: 'workspaceFileScopeId',
          source: 'lookup',
          lookup: 'workspaceFileScope',
          codec: { mode: 'strict', typeSymbol: '@eddym06/traceagent-session/types#SessionId', schema: sessionIdSchema },
        },
      ],
      cancellation: { parameter: 'signal' },
      result: {
        mode: 'strict',
        typeSymbol: '@eddym06/traceagent-api-workspace-git/types#WorkspaceSessionStatus',
        schema: sessionStatusResultSchema,
      },
      sourceLocation: { file: 'packages/api/workspace-git/src/index.ts', line: 506, column: 3 },
    },
    {
      id: '@eddym06/traceagent-api-workspace-git#workspaceGit/sessionDiff',
      service: 'workspaceGit',
      namespace: 'workspaceGit',
      method: 'sessionDiff',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'workspaceFileScope',
          wire: 'workspaceFileScopeId',
          source: 'lookup',
          lookup: 'workspaceFileScope',
          codec: { mode: 'strict', typeSymbol: '@eddym06/traceagent-session/types#SessionId', schema: sessionIdSchema },
        },
        {
          name: 'path',
          wire: 'path',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: '@eddym06/traceagent-api-workspace-git#workspaceGit/sessionDiff:path',
            schema: z.string(),
          },
        },
      ],
      cancellation: { parameter: 'signal' },
      result: { mode: 'strict', typeSymbol: '@eddym06/traceagent-api-workspace-git/types#WorkspaceGitDiff', schema: diffResultSchema },
      sourceLocation: { file: 'packages/api/workspace-git/src/index.ts', line: 527, column: 3 },
    },
    {
      id: '@eddym06/traceagent-api-workspace-git#workspaceGit/backups',
      service: 'workspaceGit',
      namespace: 'workspaceGit',
      method: 'backups',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'workspaceFileScopeId',
          wire: 'workspaceFileScopeId',
          source: 'lookup',
          lookup: 'workspaceFileScope',
          codec: { mode: 'strict', typeSymbol: '@eddym06/traceagent-session/types#SessionId', schema: sessionIdSchema },
        },
      ],
      cancellation: { parameter: 'signal' },
      result: { mode: 'strict', typeSymbol: '@eddym06/traceagent-api-workspace-git/types#WorkspaceGitBackups', schema: backupsResultSchema },
      sourceLocation: { file: 'packages/api/workspace-git/src/index.ts', line: 663, column: 3 },
    },
    {
      id: '@eddym06/traceagent-api-workspace-git#workspaceGit/restoreBackup',
      service: 'workspaceGit',
      namespace: 'workspaceGit',
      method: 'restoreBackup',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'workspaceFileScopeId',
          wire: 'workspaceFileScopeId',
          source: 'lookup',
          lookup: 'workspaceFileScope',
          codec: { mode: 'strict', typeSymbol: '@eddym06/traceagent-session/types#SessionId', schema: sessionIdSchema },
        },
        {
          name: 'ref',
          wire: 'ref',
          source: 'json',
          codec: { mode: 'strict', typeSymbol: '@eddym06/traceagent-api-workspace-git#workspaceGit/restoreBackup:ref', schema: z.string() },
        },
      ],
      cancellation: { parameter: 'signal' },
      result: { mode: 'strict', typeSymbol: '@eddym06/traceagent-api-workspace-git/types#WorkspaceGitRestore', schema: restoreResultSchema },
      sourceLocation: { file: 'packages/api/workspace-git/src/index.ts', line: 677, column: 3 },
    },
  ],
}

export default TYPERT_REMOTE
