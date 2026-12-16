/** Chat transcript preferences stored in the Host user-settings document. */

import z from '@eddym06/schemastery'

/** Settings namespace owned by the Chat target. */
export const CHAT_SETTINGS_NAMESPACE = 'ui-chat'

/** Field carrying the completed-Turn transcript presentation mode. */
export const TRANSCRIPT_VIEW_FIELD = 'transcriptView'

/** Transcript presentation modes accepted at settings boundaries. */
export const TRANSCRIPT_VIEW_MODES = ['normal', 'compact'] as const

/** Completed-Turn transcript presentation. */
export type TranscriptViewMode = typeof TRANSCRIPT_VIEW_MODES[number]

/** Default preserves the compact process disclosure introduced by Chat. */
export const DEFAULT_TRANSCRIPT_VIEW_MODE: TranscriptViewMode = 'compact'

/** Field carrying the optional USD price table used for per-Turn cost estimates. */
export const MODEL_PRICING_FIELD = 'modelPricing'

/** USD per million tokens for one model; the cache prices default to the input price when omitted. */
export interface ModelPrice {
  inputPerMTok: number
  outputPerMTok: number
  cacheReadPerMTok?: number | undefined
  cacheWritePerMTok?: number | undefined
}

/** Durable Chat section shared by the Host schema and browser scope. */
export interface ChatSettings {
  /** Presentation mode for completed Turn process content. */
  transcriptView: TranscriptViewMode
  /** Price table keyed `provider/model`; empty by default, so no cost is estimated until the user supplies prices. */
  modelPricing: Record<string, ModelPrice>
}

/* jscpd:ignore-start -- the price schema mirrors the timeout-policy settings shape; the client package cannot import a host guard. */
/** One model's prices. The cast narrows schemastery's object inference, which adds an index signature `ModelPrice` does not declare. */
const ModelPriceSchema = z.object({
  inputPerMTok: z.number().min(0).required(),
  outputPerMTok: z.number().min(0).required(),
  cacheReadPerMTok: z.number().min(0),
  cacheWritePerMTok: z.number().min(0),
}) as unknown as z<ModelPrice>
/* jscpd:ignore-end */

/** Durable Chat schema; also the wire envelope the browser scope validates against. */
export const ChatSettingsSchema: z<ChatSettings> = z.object({
  [TRANSCRIPT_VIEW_FIELD]: z.union([...TRANSCRIPT_VIEW_MODES]).default(DEFAULT_TRANSCRIPT_VIEW_MODE),
  [MODEL_PRICING_FIELD]: z.dict(ModelPriceSchema).default({}),
})
