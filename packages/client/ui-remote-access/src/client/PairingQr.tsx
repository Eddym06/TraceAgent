import { useMemo, type ReactNode } from 'react'
import qrcode from 'qrcode-generator'
import css from './RemoteAccessAction.module.css'

/** Props of the pairing code drawing. */
export interface PairingQrProps {
  /** The pairing link the phone opens. */
  readonly url: string
  /** Reader-facing description of what scanning the code does. */
  readonly label: string
}

/** Quiet zone in modules, on each side. */
const QUIET = 2
/** Finder patterns are 7 modules across. */
const FINDER = 7
/** Center square, in modules, kept clear for the logo; level H tolerates it. */
const LOGO = 7

/**
 * Build the module matrix for `url`. Error-correction level H keeps the code
 * readable with the center logo removed.
 * @param url - the pairing link.
 * @returns one row per module, true for a dark module.
 */
export function pairingModules(url: string): boolean[][] {
  const code = qrcode(0, 'H')
  code.addData(url)
  code.make()
  const count = code.getModuleCount()
  const rows: boolean[][] = []
  for (let row = 0; row < count; row++) {
    const line: boolean[] = []
    for (let column = 0; column < count; column++) line.push(code.isDark(row, column))
    rows.push(line)
  }
  return rows
}

/**
 * @param row - module row.
 * @param column - module column.
 * @param count - modules per side.
 * @returns whether the module falls inside one of the three finder patterns.
 */
function inFinder(row: number, column: number, count: number): boolean {
  const top = row < FINDER
  const bottom = row >= count - FINDER
  const left = column < FINDER
  const right = column >= count - FINDER
  return (top && left) || (top && right) || (bottom && left)
}

/**
 * @param row - module row.
 * @param column - module column.
 * @param count - modules per side.
 * @returns whether the module sits under the center logo.
 */
function inLogo(row: number, column: number, count: number): boolean {
  const from = Math.floor((count - LOGO) / 2)
  return row >= from && row < from + LOGO && column >= from && column < from + LOGO
}

/**
 * The pairing link as a styled QR: rounded modules over a teal-cyan gradient,
 * soft finder rings, and the phone mark in the cleared center.
 * @param props - see {@link PairingQrProps}.
 * @returns the inline SVG code.
 */
export function PairingQr({ url, label }: PairingQrProps): ReactNode {
  const modules = useMemo(() => pairingModules(url), [url])
  const count = modules.length
  const size = count + QUIET * 2
  const origin = Math.floor((count - LOGO) / 2) + QUIET
  const modulesMarkup: ReactNode[] = []
  for (const [row, line] of modules.entries()) {
    for (const [column, dark] of line.entries()) {
      if (!dark) continue
      if (inFinder(row, column, count) || inLogo(row, column, count)) continue
      modulesMarkup.push(
        <circle key={`${String(row)}-${String(column)}`} cx={column + QUIET + 0.5} cy={row + QUIET + 0.5} r={0.42} />,
      )
    }
  }
  const finders = [
    [QUIET, QUIET],
    [count - FINDER + QUIET, QUIET],
    [QUIET, count - FINDER + QUIET],
  ] as const
  return (
    <svg
      className={css.qr}
      viewBox={`0 0 ${String(size)} ${String(size)}`}
      role="img"
      aria-label={label}
      data-pairing-qr
    >
      <defs>
        <linearGradient id="pairing-qr-gradient" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#22d3ee" />
          <stop offset="0.55" stopColor="#14b8a6" />
          <stop offset="1" stopColor="#0ea5a4" />
        </linearGradient>
      </defs>
      <rect width={size} height={size} rx={3} className={css.qrPaper} />
      <g fill="url(#pairing-qr-gradient)">
        {modulesMarkup}
      </g>
      <g fill="none" stroke="url(#pairing-qr-gradient)" strokeWidth={1}>
        {finders.map(([x, y]) => (
          <rect key={`${String(x)}-${String(y)}`} x={x + 0.5} y={y + 0.5} width={FINDER - 1} height={FINDER - 1} rx={2} />
        ))}
      </g>
      <g fill="url(#pairing-qr-gradient)">
        {finders.map(([x, y]) => (
          <rect key={`${String(x)}-${String(y)}-core`} x={x + 2} y={y + 2} width={3} height={3} rx={1} />
        ))}
      </g>
      <rect x={origin - 0.6} y={origin - 0.6} width={LOGO + 1.2} height={LOGO + 1.2} rx={2.2} className={css.qrLogoPlate} />
      <g transform={`translate(${String(origin + 1.1)} ${String(origin + 0.7)})`} className={css.qrMark}>
        <rect x={0.2} y={0.2} width={4.2} height={5.6} rx={1.1} fill="none" strokeWidth={1.1} />
        <path d="M1.6 5.1h1.4" strokeWidth={1.1} strokeLinecap="round" fill="none" />
      </g>
    </svg>
  )
}
