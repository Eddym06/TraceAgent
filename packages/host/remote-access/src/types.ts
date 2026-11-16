/** Wire types shared by the remote-access gateway and its composer action. */

/** One device (a phone or another browser) paired with this installation. */
export interface RemoteDevice {
  /** Stable identifier; the credential record and revocation key. */
  readonly id: string
  /** Reader-facing name chosen when the device was paired. */
  readonly label: string
  /** Unix milliseconds when the device was paired. */
  readonly createdAt: number
}

/** Whether the pairing link is reachable only from this machine or from the network. */
export type RemoteReach = 'local' | 'network'

/** Live state of the public tunnel that carries a phone from another network. */
export type RemoteTunnelStatus = 'off' | 'starting' | 'on' | 'error'

/** The public tunnel as this installation sees it right now. */
export interface RemoteTunnelState {
  /** `off` before a start, `starting` while the child runs without an origin, `on` once it has one. */
  readonly status: RemoteTunnelStatus
  /** Public origin while `on`; absent otherwise. */
  readonly url?: string
  /** Reader-facing reason the last start failed, while `status` is `error`. */
  readonly error?: string
}

/** Request for the roster; `baseUrl` is the origin the caller browses through. */
export interface RemoteAccessStateInput {
  readonly baseUrl?: string
}

/** This installation's side of the pairing: where a phone can reach it, and who is paired. */
export interface RemoteAccessState {
  /** Address the printed link uses, and how far it reaches. */
  readonly reach: RemoteReach
  /** Canonical base URL without a path, token, or query. */
  readonly baseUrl: string
  /** Paired devices, oldest first. */
  readonly devices: readonly RemoteDevice[]
  /** The public tunnel, and whether this build can open one at all. */
  readonly tunnel: RemoteTunnelState
  /** False when no subprocess provider is mounted, so the toggle cannot start anything. */
  readonly tunnelAvailable: boolean
}

/** A freshly minted pairing: the device it created and the link to open on it. */
export interface RemotePairing {
  readonly device: RemoteDevice
  /** Root URL carrying this device's own token. Treat it as a secret. */
  readonly url: string
}

/** Pairing request; the label defaults when omitted. */
export interface RemotePairingInput {
  readonly label?: string
  /** Origin the caller is browsing through; the link uses it when it is http(s). */
  readonly baseUrl?: string
}

/** Device the caller wants to revoke. */
export interface RemoteDeviceInput {
  readonly id: string
}

/** Pairing outcome; failures carry a reader-facing reason. */
export type RemotePairingResult =
  | { readonly ok: true; readonly pairing: RemotePairing }
  | { readonly ok: false; readonly error: string }

/** Revocation outcome. */
export type RemoteActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string }

/** Tunnel start or stop outcome; failures carry a reader-facing reason. */
export type RemoteTunnelResult =
  | { readonly ok: true; readonly tunnel: RemoteTunnelState }
  | { readonly ok: false; readonly error: string }
