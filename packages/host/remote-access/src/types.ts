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

/** This installation's side of the pairing: where a phone can reach it, and who is paired. */
export interface RemoteAccessState {
  /** Address the printed link uses, and how far it reaches. */
  readonly reach: RemoteReach
  /** Canonical base URL without a path, token, or query. */
  readonly baseUrl: string
  /** Paired devices, oldest first. */
  readonly devices: readonly RemoteDevice[]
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
