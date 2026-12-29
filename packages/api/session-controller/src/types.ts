/** Browser-safe request, result, and lifecycle vocabulary for the Session Remote service. */

import type {
  AttachmentIdType, ImageAttachmentLimits, ImageAttachmentRef, ImageMediaType,
} from '@eddym06/traceagent-attachment'
import type { Branded } from '@eddym06/traceagent-brand'
import type { LlmAttemptId, MessageId } from '@eddym06/traceagent-llm/brand'
import type { ContentBlock } from '@eddym06/traceagent-llm'
import type { SessionId, SessionSeqCursor } from '@eddym06/traceagent-session/types'
import type { SessionProjectionMap } from '@eddym06/traceagent-session-projection/types'
import type { JobId } from '@eddym06/traceagent-jobs/brand'
import type { JsonValue } from '@eddym06/traceagent-util-values'
import type { WorkspaceId } from '@eddym06/traceagent-workspace/types'
import type { ApprovedConflict, ConflictProposal, MergePlan } from '@eddym06/traceagent-workspace-merge'
import type { CheckpointDiffEntry } from '@eddym06/traceagent-workspace-checkpoint-store'
import type { UndoTurnsReport, WorkspaceUndoTimeline } from '@eddym06/traceagent-workspace-change-journal'

declare module '@eddym06/traceagent-session-projection/types' {
  interface SessionProjectionStateMap {
    /** Host state persisted for cold Session list summaries. */
    sessionListMetadata: SessionListMetadata
    /** Host state for the boot-constant image-limit view. */
    imageLimits: null
    /** Durable model selection already used by a request and still pending for a later request. */
    modelSelection: ModelSelectionProjectionState
  }
  interface SessionProjectionMap {
    /** Persisted facts used to summarize a Session without activating it. */
    sessionListMetadata: SessionListMetadata
    /** Image-intake limits enforced by the Session prompt endpoint. */
    imageLimits: ImageAttachmentLimits
    /** Durable model selection already used and selected for the next request. */
    modelSelection: ModelSelectionProjection
  }
}

declare module '@eddym06/traceagent-session/types' {
  interface SessionEventMap {
    /**
     * Complete validated model selection requested for subsequent prompt
     * assembly. Log-only: it never enters derived model history.
     */
    'model/selection': ModelSelection
  }
}

/** Persisted hints used to summarize a cold Session. */
export interface SessionListMetadata {
  /** Whether the folded prefix contains no turn. */
  readonly blank: boolean
  /** Latest human-authored prompt time in the folded prefix. */
  readonly lastPromptAt: number | null
}

/** Every available cached wire value used as partial, possibly stale Session-list hints. */
export interface SessionProjectionHints {
  readonly asOfSeq: number
  /** Provider-validated values present in the cache; omitted keys remain unknown. */
  readonly values: SessionProjectionValues
}

/** Complete projection values at an exact Session event cursor. */
export interface SessionProjectionBaseline {
  readonly asOfSeq: number
  /** Provider-validated values; omitted keys are absent capabilities at this cut. */
  readonly values: SessionProjectionValues
}

/** Typed known projections plus JSON-safe values contributed outside this compilation face. */
export type SessionProjectionValues = Partial<SessionProjectionMap>
  & Readonly<Record<string, SessionProjectionValue>>

/**
 * Browser-submitted prompt content; the Host promotes image bytes to durable
 * references. File parts carry the opaque receipt returned by a preceding
 * `uploadFile` call on the same Session.
 */
export type PromptContentPart =
  | { readonly type: 'text'; readonly text: string }
  | {
    readonly type: 'image'
    readonly mediaType: ImageMediaType
    readonly data: string
    readonly name?: string
  }
  | { readonly type: 'file'; readonly receiptId: Branded<'file-upload-receipt-id'> }

/** Complete model selection for one Session. */
export interface ModelSelection {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}

/** Host fold state for durable model selection. */
export interface ModelSelectionProjectionState {
  /** Selection consumed by the latest recorded model request. */
  readonly lastUsed: ModelSelection | null
  /** Later user selection not yet consumed by a matching model request. */
  readonly pending: ModelSelection | null
}

/** Client view of the durable model-selection fold. */
export interface ModelSelectionProjection {
  /** Selection consumed by the latest recorded model request. */
  readonly lastUsed: ModelSelection | null
  /** Selection the next request should use, falling back to {@link lastUsed}. */
  readonly next: ModelSelection | null
}

/** One adapter-owned reasoning effort for an exact model route. */
export interface ModelReasoningEffort {
  readonly id: string
  readonly name: string
  readonly description?: string
}

/** Selectable reasoning metadata for one exact model route. */
export interface ModelReasoning {
  readonly efforts: readonly ModelReasoningEffort[]
  readonly defaultEffort?: string
}

/** One model displayed inside its provider group. */
export interface ModelCatalogModel {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly reasoning?: ModelReasoning
}

/** One provider and its successfully loaded model catalog. */
export interface ModelProviderGroup {
  readonly id: string
  readonly name: string
  readonly models: readonly ModelCatalogModel[]
}

/** One provider whose model catalog lookup failed. */
export interface ModelCatalogFailure {
  readonly id: string
  readonly name: string
  readonly message: string
}

/** Host-generation model catalog and the default used by unconfigured Sessions. */
export interface ModelCatalog {
  readonly default: ModelSelection
  /** Provider routes currently able to serve a request, including empty catalogs. */
  readonly routableProviders: readonly string[]
  readonly groups: readonly ModelProviderGroup[]
  readonly failures: readonly ModelCatalogFailure[]
}

/** One client-requested mutation of a still-pending queue item. */
export type QueueAction =
  | {
    readonly kind: 'edit'
    /** Non-empty text-only replacement content. */
    readonly content: readonly ContentBlock[]
  }
  | { readonly kind: 'remove' }
  | { readonly kind: 'steer' }

/** One Session list entry. */
export interface SessionSummary {
  readonly sessionId: SessionId
  readonly updatedAt: number
  readonly running: boolean
  readonly blank: boolean
  readonly parentSessionId?: SessionId
  readonly origin?: 'subagent'
  readonly cwd?: string
  readonly projections?: SessionProjectionHints
}

/** One session-content search result. */
export interface SessionSearchItem {
  readonly sessionId: SessionId
  readonly snippet: string
}

/** Maximum number of Sessions returned by one search. */
export const SESSION_SEARCH_RESULT_LIMIT = 20

/** Maximum search snippet length in Unicode code points. */
export const SESSION_SEARCH_SNIPPET_MAX_CODE_POINTS = 240

declare module '@eddym06/traceagent-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'session/model-unavailable': { readonly provider: string; readonly model: string }
    'session/conflict': {
      readonly sessionId: SessionId
      readonly requestedCwd: string
      readonly existingCwd?: string
    }
    'session/agent-busy': { readonly reason: string }
    'session/prompt-timeout': { readonly sessionId: SessionId; readonly timeoutMs: number }
    'session/invalid-time-zone': { readonly value: string }
    'session/workspace-attach-failed': { readonly sessionId: SessionId; readonly workspaceId: string }
    'agent-preset/conflict': {
      readonly sessionId: SessionId
      readonly requestedPreset: string
      readonly existingPreset?: string
    }
    'session/attachment-invalid': { readonly reason: string }
    'session/queue-item-not-found': { readonly itemId: MessageId }
    'session/steer-unavailable': { readonly itemId: MessageId }
    'session/title-invalid': { readonly sessionId: SessionId }
    'session/fork-unavailable': { readonly sessionId: SessionId }
    'session/project-unavailable': {
      readonly sessionId: SessionId
      readonly reason: 'no-folder' | 'subagent' | 'isolated-copy'
    }
    'session/project-name-invalid': { readonly name: string }
    'session/project-exists': { readonly path: string }
    'session/undo-unavailable': { readonly sessionId: SessionId; readonly reason: string }
    'session/undo-failed': { readonly sessionId: SessionId; readonly failed: readonly string[] }
    'session/merge-unavailable': Record<string, never>
    'session/revert-unavailable': {
      readonly sessionId: SessionId
      readonly reason: 'checkpoints-unavailable' | 'turn-not-rewindable' | 'turn-running'
    }
    'session/terminal-unavailable': { readonly sessionId: SessionId; readonly reason: string }
    'session/job-unavailable': { readonly sessionId: SessionId; readonly jobId: string }
    'subagent/not-found': {
      readonly parentSessionId: SessionId
      readonly childSessionId: SessionId
    }
    'subagent/catalog-diagnostic': {
      readonly parentSessionId: SessionId
      readonly childSessionId: SessionId
      readonly reason: 'corrupt' | 'unsupported' | 'unavailable'
    }
  }
}

/** Session-addressed request for the human-invocable skill catalog. */
export interface SkillListRequest {
  readonly sessionId: SessionId
}

/** One skill available to the Session's human-facing composer. */
export interface SkillEntry {
  /** Absolute SKILL.md path when supplied by a filesystem provider. */
  readonly path?: string
  /** Kebab-case identifier referenced as `/name`. */
  readonly name: string
  /** Short routing description. */
  readonly description: string
  /** Optional extra routing guidance. */
  readonly whenToUse?: string
  /** Whether the same skill is also advertised to the model. */
  readonly modelInvocable: boolean
}

/** Human-invocable skills visible through one Session's composition. */
export interface SkillListValue {
  readonly skills: readonly SkillEntry[]
}

/** Session list request. */
export interface SessionListRequest {
  readonly cursor?: string
}

/** Session list response value. */
export interface SessionListValue {
  readonly items: readonly SessionSummary[]
}

/** Read-only usage of the local workspace checkpoint store. */
export interface SessionCheckpointUsageValue {
  readonly available: boolean
  readonly blobs: number
  readonly manifests: number
  readonly bytesTotal: number
}

/** Two checkpoints from one session branch to compare in Trajectory. */
export interface SessionCheckpointDiffRequest {
  readonly sessionId: SessionId
  readonly baseManifestId: string
  readonly headManifestId: string
}

/** File changes and available line totals between two Session checkpoints. */
export interface SessionCheckpointDiffValue {
  readonly entries: readonly CheckpointDiffEntry[]
  readonly totalLinesAdded: number
  readonly totalLinesRemoved: number
}

/** Logical checkpoint size grouped by persisted Session. */
export interface SessionCheckpointStorageBySessionValue {
  readonly available: boolean
  readonly totalBytesStore: number
  readonly sessions: readonly {
    readonly sessionId: SessionId
    readonly sessionName: string
    readonly manifestCount: number
    readonly fileCount: number
    readonly bytesTotal: number
    readonly oldestCapturedAt: number
    readonly newestCapturedAt: number
  }[]
}

/** Request to preview merging a child session's workspace into its parent. */
export interface SessionMergePreviewRequest { readonly childSessionId: SessionId }
/** Merge plan for a child session, with the parent it merges into. */
export interface SessionMergePreviewValue { readonly parentSessionId: SessionId; readonly plan: MergePlan }
/** Request for proposed resolutions of a merge plan's conflicts. */
export interface SessionMergeProposalRequest {
  readonly childSessionId: SessionId
  readonly plan: MergePlan
  readonly context: string
}
/** Proposed resolutions for a merge plan's conflicts. */
export interface SessionMergeProposalValue { readonly proposals: readonly ConflictProposal[] }
/** Request to apply a merge plan with the conflict resolutions the user approved. */
export interface SessionMergeApplyRequest {
  readonly childSessionId: SessionId
  readonly plan: MergePlan
  readonly approvedConflicts: readonly ApprovedConflict[]
}
/** Result of applying a merge: the parent's new checkpoint manifest. */
export interface SessionMergeApplyValue { readonly resultManifestId: string }

/** Session search request. */
export interface SessionSearchRequest {
  readonly query: string
}

/** Session search response value. */
export interface SessionSearchValue {
  readonly items: readonly SessionSearchItem[]
  readonly hasMore: boolean
}

/** Session creation or explicit-id adoption request. */
export interface SessionCreateRequest {
  readonly workspaceId?: WorkspaceId
  readonly cwd?: string
  readonly sessionId?: SessionId
  readonly agentPreset?: string
}

/** Session creation response value. */
export interface SessionCreateValue {
  readonly sessionId: SessionId
  readonly agentPreset?: string
}

/** Session model-selection request. */
export interface SessionSelectModelRequest extends ModelSelection {
  readonly sessionId: SessionId
}

/** Accepted model selection after Host resolution. */
export interface SessionSelectModelValue {
  readonly selected: ModelSelection
}

/** Session rename request. */
export interface SessionRenameRequest {
  readonly sessionId: SessionId
  readonly title: string
}

/** Normalized title and the durable event position that committed it. */
export interface SessionRenameValue {
  readonly title: string
  readonly seq: number
}

/** Session fork request. */
export interface SessionForkRequest {
  readonly sessionId: SessionId
  readonly atSeq?: number
  /** Fork from the state immediately before this completed turn and rewind its workspace. */
  readonly rewindTurn?: number
}

/** Files of one completed Turn to restore to the state they had when the Turn started. */
export interface SessionRevertFilesRequest {
  readonly sessionId: SessionId
  /** Turn whose start checkpoint is the restore point. */
  readonly turn: number
  /** At most 500 workspace files, absolute or relative to the workspace root. */
  readonly paths: readonly string[]
}

/** One file that was left unchanged, with the reason. */
export interface SessionRevertFailure {
  readonly path: string
  readonly reason: 'outside-workspace' | 'unsupported-entry' | 'write-failed'
}

/** Per-file outcome of a restore; each requested path is in exactly one list. */
export interface SessionRevertFilesValue {
  readonly reverted: readonly string[]
  readonly failed: readonly SessionRevertFailure[]
}

/** Checkpoint-store usage exposed to the local settings surface. */
export interface SessionCheckpointUsageValue {
  readonly available: boolean
  readonly blobs: number
  readonly manifests: number
  readonly bytesTotal: number
}

/** Request to send one test prompt to a session and wait for its reply. */
export interface SessionPromptTestRequest {
  readonly sessionId: SessionId
  readonly prompt: string
  readonly timeoutMs?: number
}
/** Reply to a test prompt, with whether its turn can be rewound. */
export interface SessionPromptTestValue {
  readonly turn: number
  readonly response: string
  readonly rewindable: boolean
  readonly manifestId?: string
}

/** Identity of a newly forked Session. */
export interface SessionForkValue {
  readonly sessionId: SessionId
}

/** Request to describe what a Session would take into a project directory. */
export interface SessionProjectPlanRequest {
  readonly sessionId: SessionId
}

/** What a Session would take into a project directory. */
export interface SessionProjectPlanValue {
  /** Directory the project folder would be created in. */
  readonly parent: string
  /** Files only this conversation made, relative with `/` separators; they move. */
  readonly own: readonly string[]
  /** Files that were there before or that another Session also changed; they are copied. */
  readonly shared: readonly string[]
  /** Whether the conversation may have made files that were not recorded. */
  readonly incomplete: boolean
}

/** Request to continue a Session in a new project directory. */
export interface SessionProjectRequest {
  readonly sessionId: SessionId
  /** Name of the new folder and of its Workspace. */
  readonly name: string
}

/** Session that continues in its own project directory. */
export interface SessionProjectValue {
  readonly sessionId: SessionId
  /** Absolute project directory. */
  readonly path: string
  /** Moved files whose original could not be removed from the shared directory. */
  readonly left: readonly string[]
}

/** Request to restore an in-place Session's workspace from its change journal. */
export interface SessionUndoTurnsRequest {
  readonly sessionId: SessionId
  /** Lowest one-based turn to undo; that turn and every later recorded turn are undone. */
  readonly fromTurn: number
  /**
   * Journal-relative paths to restore instead of the complete plan. A subset
   * that leaves a path needing a write behind does not consume the turns.
   */
  readonly paths?: readonly string[]
  /** Report the plan without writing anything (default false). */
  readonly dryRun?: boolean
  /** Restore over a path the user changed after the turn (default false). */
  readonly force?: boolean
  /**
   * Restore the paths without conflicts and report the rest, instead of leaving
   * the workspace untouched when any path conflicts (default false).
   */
  readonly partial?: boolean
  /** Accept turns whose journal hit a storage limit, restoring the entries it kept (default false). */
  readonly allowLimited?: boolean
  /**
   * Retry only the paths an earlier `partial` undo left in conflict, on the turns
   * it already consumed (default false).
   */
  readonly retryConflicts?: boolean
}

/** Files an undo restored or removed, plus the paths it left untouched. */
export type SessionUndoTurnsValue = UndoTurnsReport

/**
 * One Session's restoration timeline.
 *
 * The turns say which ones an undo consumed; the restorations say which state
 * the workspace was put in, when, and from which turn — the distinction the
 * Trajectory sidebar needs to tell a current checkpoint from an undone one and
 * from the restoration that replaced it.
 */
export type SessionUndoTimelineValue = WorkspaceUndoTimeline

/** Session prompt request. */
export interface SessionPromptRequest {
  /** Client-minted identity persisted on the exact accepted user message. */
  readonly requestId: SessionRequestId
  readonly sessionId: SessionId
  readonly mode: 'queue' | 'steer'
  /** At least one non-whitespace text part or attachment. */
  readonly content: readonly PromptContentPart[]
  readonly clientTimeZone?: string
  /**
   * Run again from before this turn in the same Session: its messages and every
   * later one leave the model's history and the transcript. Needs an idle Agent.
   */
  readonly rewindTurn?: number
  /** With `rewindTurn`: leave the workspace files as they are instead of requiring their undo first. */
  readonly keepFiles?: boolean
}

/** Receipt after one prompt enters the target Agent inbox. */
export interface SessionPromptValue {
  readonly accepted: true
}

/** Prompt request for the headless turn-completion test API. */
export interface SessionPromptTestRequest {
  readonly sessionId: SessionId
  readonly prompt: string
  /** Maximum wait for admission and the completed response; defaults to 30 seconds and is capped at 5 minutes. */
  readonly timeoutMs?: number
}

/** Assistant response and checkpoint status for one completed test turn. */
export interface SessionPromptTestValue {
  readonly turn: number
  readonly response: string
  readonly rewindable: boolean
  readonly manifestId?: string
}

/** Durable image read request. */
export interface SessionAttachmentRequest {
  readonly sessionId: SessionId
  readonly attachmentId: AttachmentIdType
}

/** Durable image read response value. */
export interface SessionAttachmentValue {
  readonly attachment: ImageAttachmentRef
  readonly data: string
}

/** Pending queue mutation request. */
export interface SessionUpdateQueueRequest {
  readonly sessionId: SessionId
  readonly itemId: MessageId
  readonly action: QueueAction
}

/** Receipt after one pending queue mutation commits. */
export interface SessionUpdateQueueValue {
  readonly accepted: true
}

/** Active-turn cancellation request. */
export interface SessionCancelRequest {
  readonly sessionId: SessionId
}

/** Receipt after cancellation is admitted to the live Agent. */
export interface SessionCancelValue {
  readonly accepted: true
}

/** Request to open one path prepared by a Session-aware caller on the Host desktop. */
export interface SessionOpenWorkspacePathRequest {
  /** File-manager navigation when requested; omission uses the default application. */
  readonly action?: 'reveal'
  /** Path after best-effort Session workspace resolution, in Host filesystem syntax. */
  readonly path: string
}

/** Confirmation that the Host handed a workspace path to its native opener. */
export interface SessionOpenWorkspacePathValue {
  readonly opened: true
}

/** Client-minted prompt identity used to reconcile optimistic and durable messages. */
export type SessionRequestId = Branded<'session-request-id'>

declare module '@eddym06/traceagent-llm' {
  interface MessageSourceMap {
    /** Browser prompt correlation and optional Host-validated time zone. */
    'user-rpc': { kind: 'user'; rpcId: SessionRequestId; clientTimeZone?: string; rewindTurn?: number; rewindSeq?: number }
  }
}

/** Durable identity selecting an ordinary Session or one direct subagent child. */
export type SessionAddress =
  | { readonly kind: 'session'; readonly sessionId: SessionId }
  | {
    readonly kind: 'subagent'
    readonly parentSessionId: SessionId
    readonly childSessionId: SessionId
    readonly mode: 'one-shot' | 'continuable'
  }

/** One raw Session event in the Remote journal. */
export interface SessionEventEntry {
  readonly type: 'event'
  readonly event: SessionWireEvent
}

/** Current logical Session metadata carried on the browser wire. */
export interface SessionWireHeader {
  readonly version: number
  readonly id: SessionId
  readonly createdAt: number
  readonly cwd?: string
  readonly parentSession?: SessionId
  /** Whether the Session contains a fork-inherited prefix. */
  readonly isSeeded: boolean
  readonly origin?: 'subagent'
  readonly delegationDepth?: number
  readonly agentPreset?: string
}

/** Browser wire surface operation; replacement endpoints are earlier event seqs in surface order. */
export type SessionWireSurfaceOp =
  | 'append'
  | { readonly op: 'replace'; readonly startSeq: number; readonly endSeq: number }

/** One history-page record with compact Assistant streams embedded inside events. */
export type SessionHistoryRecord = SessionEventEntry

/**
 * Exact Session event envelope accepted by the Client journal adapter.
 * Surface events require surfaceOp; only non-Assistant surface events may cite earlier sources.
 * Durable readers own recognition of merge-extensible event names.
 */
export interface SessionWireEvent {
  readonly type: string
  readonly seq: number
  readonly time: number
  readonly data: JsonValue
  readonly ignorable?: true
  /** Earlier sources on current surface events; opaque JSON on unknown ignorable events. */
  readonly sourceEventSeqs?: JsonValue
  /** Canonical placement on current surface events; opaque JSON on unknown ignorable events. */
  readonly surfaceOp?: JsonValue
}

/** One message-aligned backwards-history request. */
export interface SessionPageRequest {
  readonly address: SessionAddress
  /** Inclusive log cut obtained from the corresponding follow opening frame. */
  readonly throughSeq: number
  readonly beforeSeq?: number
  readonly maxMessages?: number
}

/** One live event request for a durable Session address. */
export interface SessionFollowRequest {
  readonly address: SessionAddress
  readonly maxMessages?: number
  /** Include process-local assistant presentation frames for the Web client. */
  readonly assistantStream?: true
}

/** One active assistant attempt in a reconnect opening snapshot. */
export interface SessionAssistantStreamAttempt {
  readonly attemptId: LlmAttemptId
  /** Last durable Session seq observed when this attempt started. */
  readonly startedAfterSeq: SessionSeqCursor
  readonly turn: number
  readonly step: number
  /** Dense position expected for the next live chunk frame. */
  readonly nextIndex: number
  /** Compact detached stream accumulated at this opening revision. */
  readonly stream: readonly JsonValue[]
}

/** Complete process-local assistant state at one follow opening. */
export interface SessionAssistantStreamBaseline {
  readonly revision: number
  readonly activeAttempt?: SessionAssistantStreamAttempt
}

/** Browser wire form of one process-local assistant frame. */
export type SessionAssistantStreamFrame =
  | {
    readonly type: 'start'
    readonly attemptId: LlmAttemptId
    readonly revision: number
    readonly startedAfterSeq: SessionSeqCursor
    readonly turn: number
    readonly step: number
  }
  | {
    readonly type: 'chunk'
    readonly attemptId: LlmAttemptId
    readonly revision: number
    readonly index: number
    readonly time: number
    readonly chunk: JsonValue
  }
  | {
    readonly type: 'end'
    readonly attemptId: LlmAttemptId
    readonly revision: number
    /** Number of chunk frames represented by this terminal marker. */
    readonly index: number
    readonly outcome:
      | {
        readonly kind: 'committed'
        readonly eventType: 'assistant/message' | 'assistant/attempt'
        readonly seq: number
      }
      | { readonly kind: 'abandoned' }
  }

/** One contiguous backwards page of a Session log. */
export interface SessionPage {
  readonly records: readonly SessionHistoryRecord[]
  readonly hasMore: boolean
}

/** Complete opening window followed by ordered durable events and opted-in assistant frames. */
export type SessionFollowFrame =
  | {
    readonly type: 'snapshot'
    readonly header: SessionWireHeader
    readonly cursor: number
    readonly records: readonly SessionHistoryRecord[]
    readonly hasMore: boolean
    readonly projections: SessionProjectionBaseline
    readonly assistantStream?: SessionAssistantStreamBaseline
  }
  | SessionEventEntry
  | { readonly type: 'assistant-stream'; readonly frame: SessionAssistantStreamFrame }

/** One pending inbox occurrence in the authoritative queue snapshot. */
export interface SessionQueuedItem {
  readonly id: MessageId
  readonly placement: 'queued' | 'steering' | 'context'
  /** Prompt-RPC identity from the queued message's user source; clients retire the matching local submission echo on it. */
  readonly rpcId?: SessionRequestId
  /** JSON-safe message fields consumed by pending-queue presentation. */
  readonly message: {
    readonly id: MessageId
    readonly content: readonly JsonValue[]
  }
}

/** Browser-safe background-job row. */
export interface SessionJob {
  readonly id: JobId
  readonly kind: string
  readonly label: string
  readonly status: 'running' | 'stopping' | 'completed' | 'killed' | 'failed'
  readonly detail?: string
  readonly startedAt: number
  readonly finishedAt?: number
}

/** Request to look at one background job of a Session. */
export interface SessionJobRequest {
  readonly sessionId: SessionId
  readonly jobId: JobId
}

/** Everything one background job has printed, read without taking it from the model. */
export interface SessionJobOutputValue {
  /** The job as the Session list shows it. */
  readonly job: SessionJob
  /** Retained output from the start of the job, or its final output once settled. */
  readonly text: string
  /** Characters of earlier output dropped to stay within the retention bound. */
  readonly omitted: number
}

/** Result of asking a background job to stop. */
export interface SessionJobKillValue {
  /** `requested` for live work, `already-finished` when it had settled. */
  readonly outcome: 'requested' | 'already-finished'
}

/** Request to open (or reattach to) one interactive terminal of a Session. */
export interface SessionTerminalOpenRequest {
  readonly sessionId: SessionId
  /** Terminal to reattach to; a new one is opened when absent. */
  readonly terminalId?: string
  /** Viewer width in columns. */
  readonly cols: number
  /** Viewer height in rows. */
  readonly rows: number
}

/** Where an opened terminal runs. */
export interface SessionTerminalOpenValue {
  readonly terminalId: string
  /** Working directory the shell started in. */
  readonly cwd: string
}

/** Names one terminal of a Session. */
export interface SessionTerminalRef {
  readonly sessionId: SessionId
  readonly terminalId: string
}

/** Input typed into a terminal, escape sequences included. */
export interface SessionTerminalWriteRequest extends SessionTerminalRef {
  readonly data: string
}

/** A new viewer size for a terminal. */
export interface SessionTerminalResizeRequest extends SessionTerminalRef {
  readonly cols: number
  readonly rows: number
}

/** The terminals a Session currently keeps. */
export interface SessionTerminalListValue {
  readonly terminalIds: readonly string[]
}

/** One frame of a terminal stream: output, then the exit of the shell. */
export type SessionTerminalFrame =
  | { readonly type: 'data'; readonly text: string }
  | { readonly type: 'exit'; readonly exitCode: number | null }

/** Complete live control baseline emitted once per control stream generation. */
export interface SessionControlBaseline {
  readonly queues: Readonly<Record<SessionId, readonly SessionQueuedItem[]>>
  readonly jobs: Readonly<Record<SessionId, readonly SessionJob[]>>
  readonly projections: Readonly<Record<SessionId, SessionProjectionBaseline>>
}

/** One finished projection value and its durable watermark. */
export interface SessionProjectionUpdate {
  readonly sessionId: SessionId
  readonly key: string
  readonly value: JsonValue
  readonly seq: number
}

/** Host-wide live state stream. Each generation starts with exactly one baseline. */
export type SessionControlFrame =
  | { readonly type: 'baseline'; readonly value: SessionControlBaseline }
  | { readonly type: 'queue'; readonly sessionId: SessionId; readonly items: readonly SessionQueuedItem[] }
  | { readonly type: 'jobs'; readonly sessionId: SessionId; readonly jobs: readonly SessionJob[] }
  | ({ readonly type: 'projection' } & SessionProjectionUpdate)

declare module '@eddym06/cordis' {
  interface Events {
    /**
     * A Session became visible to Session list consumers.
     * @mode emit
     * @param summary - initial list row for the Session.
     */
    'api-session/added'(summary: SessionSummary): void
    /**
     * A Session left the live Host registry.
     * @mode emit
     * @param sessionId - removed Session identity.
     */
    'api-session/removed'(sessionId: SessionId): void
    /**
     * One Agent changed running state.
     * @mode emit
     * @param sessionId - Agent and Session identity.
     * @param running - whether the Agent is running.
     */
    'api-session/status'(sessionId: SessionId, running: boolean): void
    /**
     * One user-authored durable message advanced Session list activity.
     * @mode emit
     * @param sessionId - addressed Session identity.
     * @param updatedAt - durable message time used for list ordering.
     */
    'api-session/activity'(sessionId: SessionId, updatedAt: number): void
    /**
     * One Agent failed outside a durable turn position.
     * @mode emit
     * @param sessionId - Agent and Session identity.
     * @param message - user-safe failure chain.
     */
    'api-session/error'(sessionId: SessionId, message: string): void
  }
}

/** JSON-compatible projection value accepted by list consumers. */
export type SessionProjectionValue = JsonValue
