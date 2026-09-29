/** Wire types of the `interAgentLink` Remote: the private link between agent platforms. */

/** Link phase of this platform. */
export type InterAgentLinkPhase = 'off' | 'hosting' | 'joined'

/** Role of a platform in the link; the earliest joiner leads. */
export type InterAgentLinkRole = 'leader' | 'follower'

/** One platform in the link. */
export interface InterAgentLinkMember {
  /** Random identity the platform created when it started. */
  platformId: string
  /** Human label, the machine's host name unless the platform joined with another. */
  label: string
  /** Position in the join order; the lowest ordinal is the leader. */
  joinOrdinal: number
  /** Role derived from the join order. */
  role: InterAgentLinkRole
  /** Whether this row is the platform answering the call. */
  self: boolean
}

/** Point-in-time state of the link as this platform sees it. */
export interface InterAgentLinkState {
  /** Whether this platform is idle, hosting an invitation, or joined to another platform's. */
  phase: InterAgentLinkPhase
  /** Invitation text to copy while hosting; absent otherwise. */
  link?: string
  /** Whether the link can be reached only from this machine or from the network. */
  reach?: 'local' | 'network'
  /** Role of this platform once hosting or joined. */
  role?: InterAgentLinkRole
  /** Everyone in the link, this platform included. */
  members: InterAgentLinkMember[]
}

/** Input of `interAgentLink/joinLink`. */
export interface InterAgentJoinInput {
  /** Invitation text another platform generated. */
  link: string
}

/** Outcome of a mutating call: a failure is data, so the UI shows the reason inline. */
export interface InterAgentActionResult {
  /** Whether the call changed the link. */
  ok: boolean
  /** Failure reason when `ok` is false. */
  error?: string
}
