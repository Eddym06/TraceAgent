/** Busy-Enter preference stored in the Host user-settings document. */

import z from '@eddym06/schemastery'

/** Settings namespace owned by the conversation plugin. */
export const CONVERSATION_SETTINGS_NAMESPACE = 'ui-conversation'

/** Field carrying the delivery mode for plain Enter while an agent is busy. */
export const BUSY_ENTER_FIELD = 'busyEnter'

/** Busy-Enter behaviors accepted at settings and input boundaries. */
export const BUSY_ENTER_BEHAVIORS = ['queue', 'steer'] as const

/** Configurable meaning of plain Enter while the addressed agent is busy. */
export type BusyEnterBehavior = typeof BUSY_ENTER_BEHAVIORS[number]

/** Default preserves Enter-as-Queue for running conversations. */
export const DEFAULT_BUSY_ENTER_BEHAVIOR: BusyEnterBehavior = 'queue'

/** Field carrying the visual animation style shown inside the working Stop button. */
export const SEND_BUTTON_ANIMATION_FIELD = 'sendButtonAnimation'

/** Visual animation styles available for the composer's working Stop button. */
export const SEND_BUTTON_ANIMATIONS = ['matrix', 'equalizer', 'double-orbit', 'prism', 'fusion'] as const

/** Configurable visual animation inside the composer's working Stop button. */
export type SendButtonAnimation = typeof SEND_BUTTON_ANIMATIONS[number]

/** Default animation style: 3x3 wave matrix morphing to Stop on hover. */
export const DEFAULT_SEND_BUTTON_ANIMATION: SendButtonAnimation = 'matrix'

/** Durable conversation section shared by the Host schema and the browser scope. */
export interface ConversationSettings {
  /** Delivery mode for plain Enter while the addressed agent is busy. */
  busyEnter: BusyEnterBehavior
  /** Visual animation inside the composer's working Stop button. */
  sendButtonAnimation?: SendButtonAnimation
}

/** Durable conversation schema; also the wire envelope the browser scope validates against. */
export const ConversationSettingsSchema: z<ConversationSettings> = z.object({
  [BUSY_ENTER_FIELD]: z.union([...BUSY_ENTER_BEHAVIORS]).default(DEFAULT_BUSY_ENTER_BEHAVIOR),
  [SEND_BUTTON_ANIMATION_FIELD]: z.union([...SEND_BUTTON_ANIMATIONS]).default(DEFAULT_SEND_BUTTON_ANIMATION),
})
