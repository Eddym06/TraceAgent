/**
 * Registers the remote-access gateway for this installation.
 * @module @eddym06/traceagent-host-remote-access
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type {} from '@eddym06/traceagent-client-connection'
import type {} from '@eddym06/traceagent-host-webserver'
import type {} from '@eddym06/traceagent-subprocess'
import { RemoteAccessGateway, loadDevices, type RemoteAccessConfig } from './gateway.ts'
import { TunnelConfigSchema, assertTunnelConfig } from './tunnel.ts'

export type * from './types.ts'
export { RemoteAccessGateway, loadDevices } from './gateway.ts'
export type { RemoteAccessConfig } from './gateway.ts'
export type { TunnelConfig, TunnelSpec } from './tunnel.ts'
export { TunnelConfigSchema, assertTunnelConfig, resolveTunnelSpec, TunnelProcess } from './tunnel.ts'

/** Runtime schema for the deployable settings. */
export const Config: z<RemoteAccessConfig> = z.object({
  publicUrl: z.string(),
  defaultLabel: z.string(),
  tunnel: TunnelConfigSchema.default({}),
})

/**
 * Wait for the services the roster needs, read the persisted devices, then
 * provide the gateway. Reading first is what lets a phone paired in an earlier
 * run authenticate from its first request after a restart.
 * @param ctx - Host plugin context.
 * @param config - optional public URL, default device label, and tunnel launch.
 */
export function apply(ctx: Context, config?: RemoteAccessConfig): void {
  // A tunnel launch this deployment could never start fails the load instead of
  // waiting for the moment someone turns the tunnel on.
  assertTunnelConfig(config?.tunnel ?? {})
  ctx.inject(['credentials', 'webServer', 'connection'], (ready) => {
    void loadDevices(ready.credentials).then(
      (devices) => { new RemoteAccessGateway(ready, config ?? {}, devices) },
      (error: unknown) => { ready.logger.error(error) },
    )
  })
}

export default apply
