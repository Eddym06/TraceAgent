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
  /** `off` with no device paired, `starting` while the child runs without an origin, `on` once it has one. */
  readonly status: RemoteTunnelStatus
  /** Public origin while `on`; absent otherwise. */
  readonly url?: string
  /** Reader-facing reason the last start failed, while `status` is `error`. */
  readonly error?: string
}

/** Where this machine stands with Tailscale, from nothing installed to a published address. */
export type TailnetPhase =
  /** This build cannot run programs. */
  | 'unavailable'
  | 'not-installed'
  /** Installed, but the Tailscale service does not answer. */
  | 'not-running'
  | 'needs-login'
  /** Signed in, waiting for an administrator to approve this machine. */
  | 'needs-approval'
  /** Signed in and switched off. */
  | 'stopped'
  | 'starting'
  /** Connected, but the tailnet has MagicDNS off, so this machine has no name. */
  | 'dns-off'
  /** Connected and able to publish. */
  | 'ready'
  /** The HTTPS port already serves something else. */
  | 'port-taken'
  /** A phone in the tailnet can open this server. */
  | 'published'
  | 'error'

/** One account signed in on this machine. */
export interface TailnetAccount {
  readonly id: string
  readonly account: string
  readonly tailnet: string
  readonly current: boolean
}

/** A phone that belongs to the current tailnet. */
export interface TailnetPhone {
  readonly name: string
  readonly os: 'android' | 'ios'
  readonly online: boolean
}

/** Something the person is expected to finish in a browser. */
export interface TailnetPending {
  readonly action: 'sign-in' | 'connect' | 'enable-https'
  /** Page to open; absent until Tailscale prints it. */
  readonly url?: string
}

/** The Tailscale side of remote access as of this reading. */
export interface TailnetState {
  readonly phase: TailnetPhase
  /** Signed-in account, while there is one. */
  readonly account?: { readonly login: string; readonly tailnet: string }
  /** This machine's name in the tailnet. */
  readonly device?: string
  /** Private HTTPS address, while `published`. */
  readonly url?: string
  readonly accounts: readonly TailnetAccount[]
  readonly phones: readonly TailnetPhone[]
  /** Whether the tailnet already issues HTTPS certificates to this machine. */
  readonly httpsReady: boolean
  readonly pending?: TailnetPending
  /** Tailscale's own words for the last failure. */
  readonly error?: string
}

/** A change to this machine's Tailscale setup. */
export interface TailnetActionInput {
  readonly action: 'sign-in' | 'cancel' | 'switch' | 'sign-out' | 'connect' | 'publish' | 'replace'
  /** Account id, for `switch`. */
  readonly account?: string
}

/** Which address a new link names. */
export type RemoteRoute =
  /** The private tailnet address, published on request. */
  | 'tailscale'
  /** A public Cloudflare tunnel whose address changes on every start. */
  | 'tunnel'
  /** The configured public address, or the one the caller browses through. */
  | 'direct'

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
  /** False when no subprocess provider is mounted, so a new link cannot open a tunnel. */
  readonly tunnelAvailable: boolean
  /** This machine's Tailscale setup. */
  readonly tailnet: TailnetState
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
  /** Address the link should name. */
  readonly via: RemoteRoute
  /** Origin the caller is browsing through; the link uses it when it is http(s). */
  readonly baseUrl?: string
}

/** Device the caller wants to revoke. */
export interface RemoteDeviceInput {
  readonly id: string
}

/** Why a request was refused, for the client to word in the reader's language. */
export type RemoteRefusal = 'pending' | 'port-taken' | 'not-ready' | 'failed'

/** Pairing outcome; failures carry a reader-facing reason. */
export type RemotePairingResult =
  | { readonly ok: true; readonly pairing: RemotePairing }
  | { readonly ok: false; readonly error: string; readonly code?: RemoteRefusal }

/** Outcome of a revocation or a Tailscale change. */
export type RemoteActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string; readonly code?: RemoteRefusal }
