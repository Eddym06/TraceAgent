/**
 * Boot-time reachability sample for the native chooser: an OS dialog is created
 * on the desktop of the process that opens it, so a host process assigned to any
 * other desktop (an isolated agent desktop, a non-interactive window station)
 * opens a chooser no operator ever sees — the pick stays pending while the UI
 * waits for a window that is not on the operator's screen. Sampling that fact
 * once at boot lets the resolver keep the working in-app browser instead.
 * @module @eddym06/traceagent-host-directory-picker-auto/desktop
 */

/** `OpenInputDesktop` right needed only to name the input desktop. */
const DESKTOP_READOBJECTS = 0x0001
/** `GetUserObjectInformation` index of a desktop name. */
const UOI_NAME = 2
/** Desktop name buffer in bytes; every real name is far shorter than this. */
const NAME_BUFFER_BYTES = 512
/** UTF-16 terminator `GetUserObjectInformation` includes in the returned byte count. */
const UTF16_TERMINATOR_BYTES = 2

/** Desktop names the reachability decision compares. */
export interface DesktopNames {
  /** Desktop this process's threads are assigned to; null when it cannot be named. */
  readonly own: string | null
  /** Desktop that currently receives user input; null when it cannot be opened. */
  readonly input: string | null
}

/** Native desktop surface the Windows sample reads (Koffi-backed in production, faked in tests). */
export interface DesktopProbeBindings {
  /**
   * Name of the desktop this process's windows are created on.
   * @returns the desktop name, or null when unavailable.
   */
  ownDesktopName(): string | null
  /**
   * Name of the desktop that currently receives operator input.
   * @returns the desktop name, or null when it cannot be opened.
   */
  inputDesktopName(): string | null
}

/**
 * Whether a window opened by this process lands on the desktop an operator sees.
 * A failed sample counts as unreachable: the in-app browser still works, while
 * an unseen native dialog would wait forever.
 * @param names - sampled desktop names.
 * @returns true only when both names resolved and describe the same desktop.
 */
export function desktopReceivesInput(names: DesktopNames): boolean {
  return names.own !== null && names.input !== null && names.own === names.input
}

/**
 * Decide desktop reachability from sampled bindings. Only Windows isolates the
 * host process on a desktop of its own; every other platform's native chooser
 * draws on the display its environment selects.
 * @param bindings - native surface to sample.
 * @param platform - host platform (injected in tests).
 * @returns whether a native chooser can reach the operator's desktop.
 */
export function sampleDesktopReachability(
  bindings: DesktopProbeBindings,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (platform !== 'win32') return true
  try {
    return desktopReceivesInput({ own: bindings.ownDesktopName(), input: bindings.inputDesktopName() })
  } catch {
    // No usable Koffi/user32 surface is the same evidence as no matching name: nothing proves the dialog is visible.
    return false
  }
}

/* v8 ignore start -- real user32/koffi sampling; the Windows lane owns this arm */
/** The Koffi surface the desktop sample reads. */
interface KoffiLibrary {
  func(convention: string, name: string, result: string, args: string[]): (...args: unknown[]) => unknown
}
interface Koffi {
  load(path: string): KoffiLibrary
}

/**
 * Load the Win32 desktop bindings used by the boot sample.
 * @returns the native desktop surface.
 */
async function loadWin32DesktopBindings(): Promise<DesktopProbeBindings> {
  const koffi = (await import('koffi')).default as unknown as Koffi
  const user32 = koffi.load('user32.dll')
  const kernel32 = koffi.load('kernel32.dll')
  const getCurrentThreadId = kernel32.func('__stdcall', 'GetCurrentThreadId', 'uint32', [])
  const getThreadDesktop = user32.func('__stdcall', 'GetThreadDesktop', 'void *', ['uint32'])
  const openInputDesktop = user32.func('__stdcall', 'OpenInputDesktop', 'void *', ['uint32', 'int', 'uint32'])
  const closeDesktop = user32.func('__stdcall', 'CloseDesktop', 'int', ['void *'])
  const getUserObjectInformation = user32.func('__stdcall', 'GetUserObjectInformationW', 'int', [
    'void *', 'int', 'void *', 'uint32', 'void *',
  ])
  const nameOf = (desktop: unknown): string | null => {
    if (desktop === null || desktop === undefined) return null
    const buffer = Buffer.alloc(NAME_BUFFER_BYTES)
    const written = Buffer.alloc(4)
    if (getUserObjectInformation(desktop, UOI_NAME, buffer, buffer.length, written) === 0) return null
    const bytes = written.readUInt32LE(0)
    return buffer.subarray(0, Math.max(0, bytes - UTF16_TERMINATOR_BYTES)).toString('utf16le')
  }
  return {
    ownDesktopName: () => nameOf(getThreadDesktop(getCurrentThreadId())),
    inputDesktopName: () => {
      const input = openInputDesktop(0, 0, DESKTOP_READOBJECTS)
      try {
        return nameOf(input)
      } finally {
        // GetThreadDesktop returns a borrowed handle; only the opened input desktop is released here.
        if (input !== null && input !== undefined) closeDesktop(input)
      }
    },
  }
}
/* v8 ignore stop */

/**
 * Sample whether the host process can show a native chooser on an operator's desktop.
 * @param platform - host platform (injected in tests).
 * @param load - native binding loader (injected in tests; the real one needs Windows).
 * @returns whether the native chooser can reach the operator's desktop.
 */
export async function probeDesktopReachability(
  platform: NodeJS.Platform = process.platform,
  load: () => Promise<DesktopProbeBindings> = loadWin32DesktopBindings,
): Promise<boolean> {
  if (platform !== 'win32') return true
  return sampleDesktopReachability(await load(), platform)
}
