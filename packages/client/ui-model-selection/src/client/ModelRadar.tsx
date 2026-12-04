/** Five-axis radar that morphs between models and reasoning levels. */

import { useEffect, useRef, useState } from 'react'
import type { BenchmarkAxes } from '@eddym06/traceagent-api-remotes/client'
import css from './ModelInspector.module.css'

/** Axis order, clockwise from the top. */
export const RADAR_AXES = ['reasoning', 'code', 'speed', 'economy', 'context'] as const

/** One axis key. */
export type RadarAxis = typeof RADAR_AXES[number]

const CENTER_X = 150
const CENTER_Y = 100
const RADIUS = 68
const MORPH_MS = 420

function point(index: number, distance: number): readonly [number, number] {
  const angle = -Math.PI / 2 + index * 2 * Math.PI / RADAR_AXES.length
  return [CENTER_X + Math.cos(angle) * RADIUS * distance, CENTER_Y + Math.sin(angle) * RADIUS * distance]
}

const path = (points: readonly (readonly [number, number])[]): string =>
  points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')

/** Vertices of the published axes only: a missing axis is skipped, never drawn as zero. */
function shapeOf(values: readonly number[], axes: BenchmarkAxes): string {
  return path(RADAR_AXES.flatMap((key, index) => axes[key] === undefined ? [] : [point(index, values[index] ?? 0)]))
}

const scores = (axes: BenchmarkAxes): number[] => RADAR_AXES.map(key => Math.max(0.04, axes[key]?.score ?? 0))

function useMorph(target: readonly number[]): readonly number[] {
  const [values, setValues] = useState<readonly number[]>(target)
  const from = useRef(values)
  from.current = values
  const key = target.join()
  useEffect(() => {
    if (typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setValues(target)
      return
    }
    const origin = from.current
    const start = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const progress = Math.min(1, Math.max(0, (now - start) / MORPH_MS))
      const eased = 1 - (1 - progress) ** 3
      setValues(target.map((value, index) => (origin[index] ?? 0) + (value - (origin[index] ?? 0)) * eased))
      if (progress < 1) frame = requestAnimationFrame(step)
    })
    return () => { cancelAnimationFrame(frame) }
    // `key` is the value identity of `target`, which is rebuilt every render.
  }, [key])
  return values
}

/**
 * Draw one model's published axes, optionally over a dashed reference.
 * @param props - the inspected axes, the reference axes, localized axis names, and the accessible summary.
 * @returns the radar graphic.
 */
export function ModelRadar({ axes, reference, labels, missing, summary }: {
  axes: BenchmarkAxes
  reference: BenchmarkAxes | undefined
  labels: Readonly<Record<RadarAxis, string>>
  missing: string
  summary: string
}) {
  const values = useMorph(scores(axes))
  return (
    <svg className={css.radar} viewBox="0 0 300 204" role="img" aria-label={summary}>
      {[1, 0.66, 0.33].map(ring => (
        <polygon key={ring} className={css.ring} points={path(RADAR_AXES.map((_, index) => point(index, ring)))} />
      ))}
      {RADAR_AXES.map((key, index) => {
        const [x, y] = point(index, 1)
        const [labelX, labelY] = point(index, 1.24)
        const absent = axes[key] === undefined
        const anchor = Math.abs(labelX - CENTER_X) < 5 ? 'middle' : labelX > CENTER_X ? 'start' : 'end'
        return (
          <g key={key}>
            <line className={absent ? css.spokeMissing : css.spoke} x1={CENTER_X} y1={CENTER_Y} x2={x} y2={y} />
            <text className={absent ? css.axisMissing : css.axisName} x={labelX} y={labelY} textAnchor={anchor}>{labels[key]}</text>
            {absent && <text className={css.axisMissing} x={labelX} y={labelY + 10} textAnchor={anchor}>{missing}</text>}
          </g>
        )
      })}
      {reference !== undefined && <polygon className={css.reference} points={shapeOf(scores(reference), reference)} />}
      <polygon className={css.shape} points={shapeOf(values, axes)} />
      {RADAR_AXES.map((key, index) => {
        if (axes[key] === undefined) return null
        const [x, y] = point(index, values[index] ?? 0)
        return <circle key={key} className={css.vertex} cx={x} cy={y} r={2.6} />
      })}
    </svg>
  )
}
