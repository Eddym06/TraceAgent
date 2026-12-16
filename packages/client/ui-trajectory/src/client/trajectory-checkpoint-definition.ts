import type { Context } from '@eddym06/cordis'
import type { ConversationNodeDefinition } from '@eddym06/traceagent-client-ui-conversation/client'
import type { TrajectoryCheckpointState } from './trajectory-contract.ts'
import { trajectoryNode } from './trajectory-definition-common.ts'

function isCheckpointStart(event: Parameters<ConversationNodeDefinition['match']>[0]): boolean {
  if (event.type !== 'turn/start') return false
  return event.data.checkpointManifestId !== undefined
    || event.data.rewindable !== undefined
    || event.data.nonRewindableReasons !== undefined
}

const trajectoryCheckpointDefinition: ConversationNodeDefinition<TrajectoryCheckpointState> = {
  kind: 'trajectory-checkpoint',
  target: 'trajectory',
  match: event => isCheckpointStart(event)
    ? { id: String(event.seq), role: 'start' }
    : null,
  start: (_context, match) => {
    if (match.event.type !== 'turn/start') throw new Error('trajectory-checkpoint start requires turn/start')
    const event = match.event
    return {
      seq: event.seq,
      time: event.time,
      turn: event.data.turn,
      rewindable: event.data.rewindable === true,
      ...(event.data.checkpointFileCount === undefined ? {} : { fileCount: event.data.checkpointFileCount }),
      ...(event.data.checkpointManifestId === undefined ? {} : { manifestId: event.data.checkpointManifestId }),
      ...(event.data.nonRewindableReasons === undefined ? {} : { nonRewindableReasons: event.data.nonRewindableReasons }),
    }
  },
  update: context => context.state,
  buildViewNode: (context) => {
    const checkpoint = context.state
    return checkpoint === undefined
      ? null
      : trajectoryNode(context, checkpoint.seq, { kind: 'checkpoint', checkpoint })
  },
}

/**
 * Register persisted workspace checkpoint facts on each Trajectory target.
 * @param ctx - plugin context the call runs in.
 */
export function registerTrajectoryCheckpointDefinition(ctx: Context): void {
  ctx.uiConversation.events.register(trajectoryCheckpointDefinition)
}
