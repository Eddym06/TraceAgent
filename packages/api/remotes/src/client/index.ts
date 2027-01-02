/** Platform-neutral assembly of generated Host Remote contributions. */

import type { Context } from '@eddym06/cordis'
import agentPresetsRemote from '@eddym06/traceagent-agent-presets/remote'
import commandsRemote from '@eddym06/traceagent-commands/remote'
import settingsControllerRemote from '@eddym06/traceagent-api-settings-controller/remote'
import goalsRemote from '@eddym06/traceagent-goal/remote'
import llmRemote from '@eddym06/traceagent-llm/remote'
import dynamicRemote from '@eddym06/traceagent-cordis-host-runner/remote'
import pluginInventoryRemote from '@eddym06/traceagent-host-plugin-inventory/remote'
import messageFeedbackRemote from '@eddym06/traceagent-message-feedback/remote'
import sessionFeedbackRemote from '@eddym06/traceagent-command-feedback/remote'
import fileUploadsRemote from '@eddym06/traceagent-client-file-upload/remote'
import sessionReferencesRemote from '@eddym06/traceagent-session-reference/remote'
import subagentsRemote from '@eddym06/traceagent-subagent/remote'
import sessionRemote from '@eddym06/traceagent-api-session-controller/remote'
import workspaceRemote from '@eddym06/traceagent-api-workspace-controller/remote'
import workspaceFilesRemote from '@eddym06/traceagent-api-workspace-files/remote'
import modelBenchmarksRemote from '@eddym06/traceagent-api-model-benchmarks/remote'
import workspaceGitRemote from '@eddym06/traceagent-api-workspace-git/remote'
import agentMemoryManagerRemote from '@eddym06/traceagent-host-agent-memory-manager/remote'
import changeProposalsRemote from '@eddym06/traceagent-change-proposals/remote'
import envylockManagerRemote from '@eddym06/traceagent-host-envylock-manager/remote'
import extensionManagerRemote from '@eddym06/traceagent-host-extension-manager/remote'
import externalAgentsRemote from '@eddym06/traceagent-host-external-agents/remote'
import mcpManagerRemote from '@eddym06/traceagent-host-mcp-manager/remote'
import skillManagerRemote from '@eddym06/traceagent-host-skill-manager/remote'
import remoteAccessRemote from '@eddym06/traceagent-host-remote-access/remote'
import type { ClientRemote } from '@eddym06/traceagent-api-gateway/client'

export type { ClientRemote } from '@eddym06/traceagent-api-gateway/client'
export type { PluginInventorySnapshot } from '@eddym06/traceagent-host-plugin-inventory/types'
export type {} from '@eddym06/traceagent-agent-presets/remote'
export type {} from '@eddym06/traceagent-commands/remote'
export type {} from '@eddym06/traceagent-api-settings-controller/remote'
export type {} from '@eddym06/traceagent-goal/remote'
export type {} from '@eddym06/traceagent-llm/remote'
export type {} from '@eddym06/traceagent-host-plugin-inventory/remote'
export type {} from '@eddym06/traceagent-message-feedback/remote'
export type {} from '@eddym06/traceagent-command-feedback/remote'
export type {} from '@eddym06/traceagent-client-file-upload/remote'
export type {} from '@eddym06/traceagent-session-reference/remote'
export type {} from '@eddym06/traceagent-subagent/remote'
export type * from '@eddym06/traceagent-subagent/client'
export type {} from '@eddym06/traceagent-api-session-controller/remote'
export type * from '@eddym06/traceagent-api-session-controller/types'
export type {} from '@eddym06/traceagent-api-workspace-controller/remote'
export type * from '@eddym06/traceagent-api-workspace-controller/types'
export type {} from '@eddym06/traceagent-api-workspace-files/remote'
export type {} from '@eddym06/traceagent-api-workspace-git/remote'
export type {} from '@eddym06/traceagent-api-model-benchmarks/remote'
export type * from '@eddym06/traceagent-api-model-benchmarks/types'
export type {} from '@eddym06/traceagent-host-agent-memory-manager/remote'
export type {} from '@eddym06/traceagent-change-proposals/remote'
export type {} from '@eddym06/traceagent-host-envylock-manager/remote'
export type {} from '@eddym06/traceagent-host-extension-manager/remote'
export type {} from '@eddym06/traceagent-host-external-agents/remote'
export type {} from '@eddym06/traceagent-host-mcp-manager/remote'
export type {} from '@eddym06/traceagent-host-skill-manager/remote'
export type {} from '@eddym06/traceagent-host-remote-access/remote'
export type * from '@eddym06/traceagent-host-agent-memory-manager/types'
export type * from '@eddym06/traceagent-host-envylock-manager/types'
export type * from '@eddym06/traceagent-host-extension-manager/types'
export type * from '@eddym06/traceagent-host-external-agents/types'
export type * from '@eddym06/traceagent-host-mcp-manager/types'
export type * from '@eddym06/traceagent-host-skill-manager/types'
export type * from '@eddym06/traceagent-host-remote-access/types'
export type * from '@eddym06/traceagent-api-workspace-files/types'
export type { SessionJob as JobView } from '@eddym06/traceagent-api-session-controller/types'
// The forwarded-event allowlist's selection seat: without it in the consumer's
// compilation face `TypertRemoteEvent` is `never` and every `$on` call fails.
export type { ApiRemoteForwardedEvent } from '../types.ts'
// The owner packages' client-safe `./types` exports supply the `Events`
// signatures `$on` hands to a listener, so a consumer reads the very
// declaration the Host emits rather than a flattened restatement of it.
export type {} from '@eddym06/traceagent-commands/types'
export type {} from '@eddym06/traceagent-cordis-host-runner/types'
export type {} from '@eddym06/traceagent-credentials/types'
export type {} from '@eddym06/traceagent-envylock/types'
export type {} from '@eddym06/traceagent-llm/types'
export type {} from '@eddym06/traceagent-agent-presets/types'
export type {} from '@eddym06/traceagent-settings/types'
export type {} from '@eddym06/traceagent-user-approval/types'
export type {} from '@eddym06/traceagent-user-questions/types'
export type {} from '@eddym06/traceagent-api-session-controller/types'

/**
 * The carrier's Client-facing types, re-exported so a business package names one
 * assembly package instead of both this facade and the Connection plugin. Type-only:
 * the carrier's runtime values stay behind their own module edge.
 */
export type {
  ConnectionHandle, ConnectionSinks, ContentBlock,
  MessageId,
  RpcId, RpcRequest, RpcResponse, RpcResult, SessionId,
  StreamChunk,
} from '@eddym06/traceagent-client-connection/client'
export type {} from '@eddym06/traceagent-api-gateway/client'
export type {} from '@eddym06/traceagent-cordis-host-runner/remote'

// The payload vocabulary of the selected namespaces, re-exported so a Client
// contribution can name what it sends and receives without importing a Host
// package: this assembly is the one place both planes legitimately meet.
export type {
  ApprovalRequestId,
  CordisHalfState,
  CordisDynamicPackageId,
  CordisDynamicPluginId,
  CordisDynamicPluginRunId,
  CordisDynamicRunMode,
  CordisInspectMethodManifest,
  CordisInspectPlatform,
  CordisInspectProviderManifest,
  CordisInspectProviderView,
  CordisInspectQueryRequest,
  CordisInspectQueryResolution,
  CordisInspectQueryResolved,
  CordisInspectRequestId,
  CordisInspectResolveAck,
  CordisRunDiagnostic,
  CordisRunStatus,
  DynamicCordisClientSource,
  DynamicCordisHostHalfResult,
  DynamicCordisInventoryRow,
  DynamicCordisInvokeResult,
  DynamicCordisPackage,
  DynamicCordisRequestResolved,
  DynamicCordisResolveAck,
  DynamicCordisRetracted,
  DynamicCordisRunRequest,
  DynamicCordisRunResolution,
  DynamicCordisRunAttempt,
  DynamicCordisRunResponse,
  DynamicCordisStopResponse,
  DynamicCordisUndefineReceipt,
  RequestRunOutcome,
} from '@eddym06/traceagent-cordis-host-runner/types'
// Credential state vocabulary for the credentials namespace (values never ride it).
export type { CredentialInfo } from '@eddym06/traceagent-credentials/types'
// Redacted namespace vocabulary for the settings namespace (secrets never ride
// it). It travels with its seam, whose `./types` the Client face already reads.
export type {
  SettingsDescribeValue, SettingsNamespaceView, SettingsPathOpView, SettingsSecretView,
} from '@eddym06/traceagent-settings/types'
// Provider registry and discovery vocabulary for the llm namespace.
export type {
  LlmConfigurableProvider, LlmDiscoveredModel,
  LlmModelDiscoveryRequest, LlmProviderInfo,
} from '@eddym06/traceagent-llm/types'
// Reference-discovery result vocabulary for the fileReferences and
// sessionReferenceResolver namespaces.
export type { FileReferenceCandidate } from '@eddym06/traceagent-file-reference/types'
export type { SessionReferenceMentionCandidate } from '@eddym06/traceagent-session-reference/types'

// The Remote failure vocabulary, re-exported so business packages keep naming
// this assembly alone. Types only: a value export would make spec imports load
// this module's owner /remote artifacts; specs take RemoteError from
// ta-client-test-runtime instead.
export type {
  RemoteErrorCode, RemoteErrorDetailsMap, RemoteFailure, RemoteResult,
} from '@eddym06/traceagent-typert-protocol'
export type { RemoteHostFacts } from '@eddym06/traceagent-api-gateway/client'

declare module '@eddym06/cordis' {
  interface Context {
    /** Generated Remote namespaces selected by this Client assembly. */
    remote: ClientRemote
  }
}

/** Required service: the typed Client Remote contribution mount. */
export const inject = ['remote']

/**
 * Mount the Host capabilities explicitly selected for this Client assembly.
 * @param ctx - Client Cordis root carrying the typed API service.
 * @returns disposer after every selected Remote namespace is ready.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const disposers: Array<() => Promise<void>> = []
  try {
    for (const contribution of [
      agentPresetsRemote, commandsRemote, settingsControllerRemote, goalsRemote, llmRemote, dynamicRemote,
      pluginInventoryRemote, messageFeedbackRemote, sessionFeedbackRemote, fileUploadsRemote, sessionReferencesRemote,
      subagentsRemote, sessionRemote, workspaceRemote, workspaceFilesRemote, workspaceGitRemote,
      agentMemoryManagerRemote, mcpManagerRemote, skillManagerRemote, remoteAccessRemote, modelBenchmarksRemote,
      externalAgentsRemote, envylockManagerRemote, extensionManagerRemote, changeProposalsRemote,
    ]) {
      disposers.push(await ctx.remote.$mount(contribution))
    }
  } catch (error) {
    for (const dispose of disposers.reverse()) await dispose()
    throw error
  }
  // Unwound in reverse mount order, so a namespace never outlives one mounted
  // after it.
  return async () => {
    for (const dispose of disposers.reverse()) await dispose()
  }
}
