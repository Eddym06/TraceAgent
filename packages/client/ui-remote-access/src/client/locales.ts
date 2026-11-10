/** Copy dictionaries for the remote-control composer action. */

/** English dictionary. */
export const en = {
  trigger: 'Remote control',
  title: 'Remote control',
  close: 'Close',
  statusOff: 'No devices paired',
  statusPaired: 'Control from another device',
  intro: 'Pair a phone or another browser with its own token. It opens the same sessions you see here, and you can revoke it at any time.',
  labelField: 'Device name',
  labelPlaceholder: 'My phone',
  generate: 'Create link',
  generating: 'Creating…',
  linkLabel: 'Open this link on the other device',
  qrLabel: 'Pairing code that opens this device\'s link',
  copy: 'Copy',
  copied: 'Copied',
  linkHint: 'Treat this link as a password: it signs that device in. Create one link per device.',
  reachLocal: 'This link only works on this machine. To reach it from a phone on another network, expose the server through a tailnet or a tunnel and set publicUrl.',
  reachNetwork: 'This link is reachable from the network.',
  devices: 'Paired devices',
  noDevices: 'Nothing paired yet.',
  pairedAt: 'Paired {date}',
  revoke: 'Revoke',
  revoking: 'Revoking…',
  failed: 'Action failed: {reason}',
  unavailable: 'The remote-control state could not be read right now.',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  trigger: 'Control remoto',
  title: 'Control remoto',
  close: 'Cerrar',
  statusOff: 'Sin dispositivos',
  statusPaired: 'Control desde otro dispositivo',
  intro: 'Empareja un móvil u otro navegador con su propio token. Verá las mismas sesiones que tienes aquí y puedes revocarlo cuando quieras.',
  labelField: 'Nombre del dispositivo',
  labelPlaceholder: 'Mi móvil',
  generate: 'Crear enlace',
  generating: 'Creando…',
  linkLabel: 'Abre este enlace en el otro dispositivo',
  qrLabel: 'Código QR que abre el enlace de este dispositivo',
  copy: 'Copiar',
  copied: 'Copiado',
  linkHint: 'Trata este enlace como una contraseña: inicia sesión en ese dispositivo. Crea un enlace por dispositivo.',
  reachLocal: 'Este enlace solo funciona en este equipo. Para llegar desde un móvil en otra red, expón el servidor por una tailnet o un túnel y define publicUrl.',
  reachNetwork: 'Este enlace es accesible desde la red.',
  devices: 'Dispositivos emparejados',
  noDevices: 'Todavía no hay ninguno.',
  pairedAt: 'Emparejado el {date}',
  revoke: 'Revocar',
  revoking: 'Revocando…',
  failed: 'La acción falló: {reason}',
  unavailable: 'No se pudo leer el estado del control remoto en este momento.',
}

/** Dictionary key union of the remote-control action. */
export type RemoteAccessLocaleKey = keyof typeof en
