/**
 * InterAgent coordination vocabulary: the shared types for a network of physically separate
 * agent platforms that agree on which platform edits which file and mirror one another's edits.
 *
 * This module declares the seam and nothing else. `InterAgentService` is the Service Definition;
 * a provider opening a private link between platforms implements it, and the Web header action
 * plus the agent lifecycle hooks consume it. No provider ships here, so every operation is
 * declared only by its caller-visible result.
 *
 * Paths in this vocabulary are repository-relative and normalized the way the Team task board
 * normalizes its advisory write scopes, so one platform's path naming compares directly with
 * another's.
 */

import type { Branded } from '@eddym06/traceagent-brand'

/** Identifies one physically separate agent platform joined to an InterAgent network. */
export type PlatformId = Branded<'PlatformId'>

/**
 * Brand a platform identity.
 * @param value - Stable platform identity produced by the provider.
 * @returns The same string branded as a platform identity.
 */
export function PlatformId(value: string): PlatformId {
  return value as PlatformId
}

/** Identifies one private link invitation a platform generated for others to join. */
export type InvitationId = Branded<'InvitationId'>

/** Identifies one grant of exclusive edit rights over the paths a candidate named. */
export type LockGrantId = Branded<'LockGrantId'>

/** Identifies one platform's submitted intent to edit. */
export type CandidateId = Branded<'CandidateId'>

/**
 * Monotonic counter identifying one uninterrupted leadership period.
 *
 * A leader that loses its link increments the term when leadership returns to it, so a grant
 * issued under an older term is distinguishable from one issued after a handoff.
 */
export type LeadershipTerm = number

/** Whether a platform issues coordination decisions or follows them. */
export type InterAgentRole = 'leader' | 'follower'

/**
 * Lifecycle of this platform's link to an InterAgent network.
 *
 * `hosting` has generated an invitation and may accept joins; `joining` is connecting through a
 * received invitation; `joined` is a member of a network with at least one peer.
 */
export type InterAgentLinkPhase = 'off' | 'hosting' | 'joining' | 'joined'

/** One platform's membership in one InterAgent network. */
export interface InterAgentMember {
  readonly platformId: PlatformId
  /**
   * Position in the join order, lowest first.
   *
   * Leadership follows this value alone, so every platform that holds the same roster computes
   * the same successor without a further exchange.
   */
  readonly joinOrdinal: number
  readonly role: InterAgentRole
  /** Human-readable platform name shown in the link panel. */
  readonly label: string
}

/** One private link invitation, in the form another platform joins with. */
export interface InterAgentInvitation {
  readonly invitationId: InvitationId
  /** Opaque link text the user copies to another platform. */
  readonly link: string
  /** Platform that generated the invitation. */
  readonly hostPlatformId: PlatformId
}

/** What the InterAgent header action renders. */
export interface InterAgentLinkView {
  readonly phase: InterAgentLinkPhase
  /** Present while this platform is `hosting`, as the text the user copies. */
  readonly link?: string
  /** This platform's role once `joined`; absent otherwise. */
  readonly role?: InterAgentRole
  /** Current leadership term; absent while `off`. */
  readonly term?: LeadershipTerm
  readonly members: readonly InterAgentMember[]
}

/** What one change does to the files it names. */
export type EditIntent = 'configuration' | 'function-body' | 'file-structure'

/**
 * What one platform intends to change, submitted to the leader before it acts.
 *
 * `intent` and `description` are the leader's inputs when it orders competing candidates. Their
 * ranking is a leader decision, not a fixed precedence, because the leader may weigh the
 * description against the paths and the intent.
 */
export interface EditCandidate {
  readonly candidateId: CandidateId
  readonly platformId: PlatformId
  /** Repository-relative paths this platform will write. */
  readonly paths: readonly string[]
  /** What the platform intends to change, in its own words. */
  readonly description: string
  readonly intent: EditIntent
}

/** One grant of exclusive edit rights over the paths a candidate named. */
export interface LockGrant {
  readonly grantId: LockGrantId
  readonly holder: PlatformId
  readonly paths: readonly string[]
  /** Term that issued the grant; a grant naming an older term is void. */
  readonly term: LeadershipTerm
}

/** Whether the leader authorized a candidate to start writing. */
export type LockDecision =
  | { readonly outcome: 'granted'; readonly grant: LockGrant }
  | { readonly outcome: 'queued'; readonly ahead: readonly CandidateId[] }
  | { readonly outcome: 'refused'; readonly reason: string }

/** One file version one platform observed and can publish to the other platforms. */
export interface FileChangeEvent {
  readonly origin: PlatformId
  /** Repository-relative path of the changed file. */
  readonly path: string
  /** Provider version of the published content; absent when the origin observed the file gone. */
  readonly version?: string
  /** Present and true when the origin observed the file gone. */
  readonly absent?: boolean
}

/** One file a platform intends to touch, with the digest of its current content. */
export interface FileDigest {
  /** Repository-relative path. */
  readonly path: string
  readonly digest: string
}

/**
 * What one platform contributes to a shared-checkout comparison.
 *
 * `files` are the files the platform intends to touch, not the complete working tree: two
 * platforms share a checkout when those files agree, whatever their directories are named.
 */
export interface CheckoutProbe {
  readonly platformId: PlatformId
  /** Display name of the working directory. */
  readonly rootLabel: string
  readonly files: readonly FileDigest[]
}

/** Outcome of comparing the files two platforms intend to touch. */
export interface SharedCheckoutAssessment {
  readonly verdict: 'shared' | 'divergent' | 'unknown'
  readonly comparedFiles: number
  readonly matchingFiles: number
  /** Why the comparison reached its verdict, including the paths that disagreed. */
  readonly reason: string
}

/**
 * Trigger accepted by the leadership machine.
 *
 * `leader-lost` covers every way the current leader stops participating, including a dropped
 * link and a leader that left deliberately.
 */
export type LeadershipTrigger = 'link-established' | 'member-joined' | 'leader-lost'

/** Leadership state derived from the roster, independent of who observes it. */
export interface LeadershipState {
  readonly term: LeadershipTerm
  readonly role: InterAgentRole
  readonly leader?: PlatformId
}

/**
 * Select the leader a roster implies.
 *
 * The connected member with the lowest `joinOrdinal` leads, so a roster that lost its leader
 * resolves to the platform that joined next and every platform holding that roster agrees.
 * @param members - Connected members, in any order.
 * @returns The leading platform, or `undefined` when the roster is empty.
 */
export function electLeader(members: readonly InterAgentMember[]): PlatformId | undefined {
  return members.reduce<InterAgentMember | undefined>(
    (lowest, member) => lowest === undefined || member.joinOrdinal < lowest.joinOrdinal ? member : lowest,
    undefined,
  )?.platformId
}

/**
 * InterAgent coordination service: the Service Definition half of the seam.
 *
 * A provider owns the private link, the roster, and the lock bookkeeping. Neither the Web header
 * action nor the lifecycle hooks create a link of their own.
 */
export interface InterAgentService {
  /** Current link state for this platform, including its invitation while `hosting`. */
  link(): Promise<InterAgentLinkView>
  /** Generate a private invitation and begin accepting joins. */
  open(): Promise<InterAgentInvitation>
  /** Join a network through an invitation received from another platform. */
  join(invitation: InterAgentInvitation): Promise<void>
  /** Leave the network and release every grant this platform holds. */
  close(): Promise<void>
  /** Submit what this platform is about to change, and wait for the leader's decision. */
  submit(candidate: EditCandidate): Promise<LockDecision>
  /** Announce a file version this platform changed, so the others can mirror it. */
  publish(change: FileChangeEvent): Promise<void>
  /** Observe the roster and the file changes the other platforms published. */
  changes(signal?: AbortSignal): AsyncIterable<InterAgentLinkView | FileChangeEvent>
}
