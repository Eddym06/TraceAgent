/**
 * Hand-authored Client Remote contribution for the `modelBenchmarks` namespace,
 * in the shape `@eddym06/traceagent-typert-generator` emits. Source-mode tests
 * import it; published builds generate `lib/typert.remote-client.js` from the
 * service's decorated method.
 * @module @eddym06/traceagent-api-model-benchmarks/remote
 */
/* v8 ignore file -- generated-shape data module; see the file doc comment. */

import { z } from 'zod'
import type { RemoteResult, TypertRemoteContribution } from '@eddym06/traceagent-typert-protocol'
import type { BenchmarkModelRef, BenchmarkSnapshot } from './types.ts'

const refSchema = z.object({ provider: z.string().readonly(), model: z.string().readonly(), name: z.string().readonly() })

const axisSchema = z.object({
  score: z.number().readonly(),
  raw: z.number().readonly(),
  source: z.union([z.literal('artificial-analysis'), z.literal('design-arena'), z.literal('openrouter'), z.literal('benchlm')]).readonly(),
})

const statusSchema = z.object({
  state: z.union([z.literal('ready'), z.literal('missing-key'), z.literal('error'), z.literal('empty')]).readonly(),
  models: z.number().readonly(),
  fetchedAt: z.string().readonly().optional(),
  message: z.string().readonly().optional(),
})

const axesSchema = z.object({
  reasoning: axisSchema.readonly().optional(),
  code: axisSchema.readonly().optional(),
  speed: axisSchema.readonly().optional(),
  economy: axisSchema.readonly().optional(),
  context: axisSchema.readonly().optional(),
})

const snapshotSchema = z.object({
  profiles: z.array(z.object({
    provider: z.string().readonly(),
    model: z.string().readonly(),
    match: z.union([z.literal('name'), z.literal('undated'), z.literal('alias')]).readonly(),
    variants: z.array(z.object({
      effort: z.string().readonly(),
      label: z.string().readonly(),
      axes: axesSchema.readonly(),
    })).readonly(),
  })).readonly(),
  artificialAnalysis: statusSchema.readonly(),
  openRouter: statusSchema.readonly(),
  benchLm: statusSchema.readonly(),
  credentialRef: z.string().readonly(),
  keyConfigured: z.boolean().readonly(),
  refreshing: z.boolean().readonly(),
})

declare module '@eddym06/traceagent-typert-protocol' {
  interface TypertRemoteNamespace$6d6f64656c42656e63686d61726b73 {
    lookup: (models: readonly BenchmarkModelRef[], refresh: boolean) => Promise<RemoteResult<BenchmarkSnapshot>>
  }
  interface TypertRemoteMap {
    'modelBenchmarks/lookup': (models: readonly BenchmarkModelRef[], refresh: boolean) => Promise<RemoteResult<BenchmarkSnapshot>>
  }
  interface TypertRemoteNamespaceMap {
    'modelBenchmarks': TypertRemoteNamespace$6d6f64656c42656e63686d61726b73
  }
}

/** The `modelBenchmarks` namespace's Client Remote descriptors, schemas, and codecs. */
export const TYPERT_REMOTE: TypertRemoteContribution = {
  package: '@eddym06/traceagent-api-model-benchmarks',
  descriptors: [{
    id: '@eddym06/traceagent-api-model-benchmarks#modelBenchmarks/lookup',
    service: 'modelBenchmarks',
    namespace: 'modelBenchmarks',
    method: 'lookup',
    invocation: { kind: 'direct' },
    parameters: [
      {
        name: 'models', wire: 'models', source: 'json',
        codec: { mode: 'strict', typeSymbol: '@eddym06/traceagent-api-model-benchmarks#modelBenchmarks/lookup:models', schema: z.array(refSchema) },
      },
      {
        name: 'refresh', wire: 'refresh', source: 'json',
        codec: { mode: 'strict', typeSymbol: '@eddym06/traceagent-api-model-benchmarks#modelBenchmarks/lookup:refresh', schema: z.boolean() },
      },
    ],
    result: { mode: 'strict', typeSymbol: '@eddym06/traceagent-api-model-benchmarks/types#BenchmarkSnapshot', schema: snapshotSchema },
    sourceLocation: { file: 'packages/api/model-benchmarks/src/index.ts', line: 130, column: 3 },
  }],
}

export default TYPERT_REMOTE
