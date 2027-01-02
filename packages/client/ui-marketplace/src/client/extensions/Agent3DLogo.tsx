import type { ReactNode } from 'react'
import type { IconProps } from '@eddym06/traceagent-client-ui-primitives'

/** Faces of the mark, from `frontend/public/icon.svg` of the Agent3D repository. */
const FACES = [
  ['-1.732,1 0,2 0,1 -1.732,0', '#2f7ccb'],
  ['0,2 1.732,1 1.732,0 0,1', '#1b5798'],
  ['-1.732,0 0,1 1.732,0 0,-1', '#4a94de'],
  ['0.866,0.5 -0.866,-0.5 -0.866,-1.5 0.866,-0.5', '#eb6b2f'],
  ['1.732,0 0.866,0.5 0.866,-0.5 1.732,-1', '#c44710'],
  ['0,-2 1.732,-1 0.866,-0.5 -0.866,-1.5', '#ff9159'],
  ['-1.732,0 -0.866,0.5 -0.866,-0.5 -1.732,-1', '#2f7ccb'],
  ['-0.866,0.5 0,0 0,-1 -0.866,-0.5', '#1d5fa8'],
  ['-1.732,-1 -0.866,-0.5 0,-1 -0.866,-1.5', '#5aa2e8'],
] as const

/**
 * The Agent3D mark, always next to its name.
 * @param props.size - width and height in px.
 * @param props.className - placement class.
 * @returns the mark, hidden from assistive technology.
 */
export function Agent3DLogo({ size = 16, className }: IconProps): ReactNode {
  return (
    <svg className={className} width={size} height={size} viewBox="-2.05 -2.05 4.1 4.1" aria-hidden="true">
      {FACES.map(([points, fill]) => <polygon key={points} points={points} fill={fill} />)}
    </svg>
  )
}
