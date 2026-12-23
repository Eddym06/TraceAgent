/** Proposal vocabulary shared by the Host service, the session log, and the Web client. */

import type { Branded } from '@eddym06/traceagent-brand'

/** Name of one proposal within its session: `p1`, `p2`, and so on. */
export type ProposalId = Branded<'ProposalId'>

/**
 * Where a proposal stands. `ready`, `conflict`, and `undone` can be applied;
 * `failed`, `stale`, and `discarded` are final.
 */
export type ProposalState =
  /** The project is being copied and the edits are written into one of the copies. */
  | 'preparing'
  /** The current and the changed version are being started and captured. */
  | 'building'
  /** Before and After can be compared. The project is unchanged. */
  | 'ready'
  /** The edits are being written into the project. */
  | 'applying'
  /** The edits are in the project. */
  | 'applied'
  /** The user took an applied proposal back. */
  | 'undone'
  /** Before and After could not be shown. */
  | 'failed'
  /** The user turned the proposal down. */
  | 'discarded'
  /** A file of the proposal changed in the project after the comparison was made. */
  | 'stale'
  /** The project could not be written; every file is as it was. */
  | 'conflict'

/** Step of an unfinished comparison that the user can follow. */
export type ProposalStage = 'copying' | 'starting' | 'capturing'

/** Screen a page is captured at. */
export type ProposalViewName = 'desktop' | 'mobile'

/** Version of the app a capture shows. */
export type ProposalSide = 'before' | 'after'

/** One file a proposal writes. */
export interface ProposalFile {
  /** Path relative to the project, with forward slashes. */
  readonly path: string
  readonly kind: 'added' | 'modified' | 'deleted'
}

/** One screen both versions were captured at. */
export interface ProposalView {
  readonly name: ProposalViewName
  /** Width of the page in CSS pixels. */
  readonly width: number
  /** Height of each capture in CSS pixels; a long page is cut. */
  readonly heights: Readonly<Record<ProposalSide, number>>
  /** Share of the pixels that differ, from 0 to 1. */
  readonly changed: number
  /** Distance from the top of the page to the first difference, in CSS pixels; absent when nothing differs. */
  readonly changedFrom?: number
}

/** Why a proposal could not be shown or written. */
export interface ProposalFailure {
  readonly code:
    /** The project, or its dependencies, could not be copied. */
    | 'copy'
    /** The app did not start in its copy. */
    | 'start'
    /** The page could not be opened or captured. */
    | 'capture'
    /** The build was cancelled, or TraceAgent closed while it ran. */
    | 'interrupted'
    /** A file of the project could not be written. */
    | 'write'
  /** Version that failed, when only one did. */
  readonly side?: ProposalSide
  /** The command or file involved and the last lines it printed. */
  readonly detail: string
}

/** One proposal as the session log records it and the client shows it. */
export interface ProposalInfo {
  readonly id: ProposalId
  /** Earlier proposal this one adjusts. */
  readonly basedOn?: ProposalId
  /** Short name of the change. */
  readonly title: string
  /** One sentence on what changes on screen. */
  readonly summary: string
  readonly state: ProposalState
  readonly stage?: ProposalStage
  /** Path and query of the captured page. */
  readonly page: string
  /** Whether the copies held the project's `.env` files, so the app used its real services. */
  readonly realData: boolean
  readonly files: readonly ProposalFile[]
  /** Captured screens; empty until the proposal is ready. */
  readonly views: readonly ProposalView[]
  readonly failure?: ProposalFailure
  /** Files that no longer have the content the comparison was made with. */
  readonly changedFiles?: readonly string[]
}

/** Client value of the `changeProposals` projection: every proposal of the session, oldest first. */
export type ProposalList = readonly ProposalInfo[]

/** Both versions of one text file of a proposal. */
export interface ProposalFileDiff extends ProposalFile {
  /** Content the project had; `null` for an added file. */
  readonly before: string | null
  /** Content the proposal writes; `null` for a deleted file. */
  readonly after: string | null
}

/** One captured page. */
export interface ProposalCapture {
  readonly mediaType: 'image/png' | 'image/jpeg'
  /** Image bytes in Base64. */
  readonly data: string
}

/** The proposal after one transition, as the session log records it. */
export interface ProposalStateRecord {
  readonly proposal: ProposalInfo
}

declare module '@eddym06/traceagent-session/types' {
  interface SessionEventMap {
    /**
     * One transition of a visual change proposal. Log-only: it carries the whole
     * proposal without file contents or images, and the last one of an id is its state.
     */
    'proposal/state': ProposalStateRecord
  }
}

declare module '@eddym06/traceagent-session-projection/types' {
  interface SessionProjectionMap {
    /** Visual change proposals of the session, oldest first. */
    changeProposals: ProposalList
  }
  interface SessionProjectionStateMap {
    changeProposals: ProposalList
  }
}
