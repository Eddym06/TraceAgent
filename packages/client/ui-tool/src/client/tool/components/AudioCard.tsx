/** The expanded body of an audio tool row: levels, segment timeline, transcript. @module */
import type { TranslateNS } from '@eddym06/traceagent-client-ui-slots'
import type { AudioCardModel, AudioSegment } from '../models/audio-card-model.ts'
import css from './AudioCard.module.css'

/** Props of {@link AudioCard}. */
export interface AudioCardProps {
  readonly card: AudioCardModel
  readonly t: TranslateNS<'conversation'>
}

/**
 * Seconds with one decimal, the unit every audio time on the card uses.
 * @param ms - milliseconds.
 * @param t - conversation translator.
 * @returns the text, such as `1.5 s`.
 */
export function formatSeconds(ms: number, t: AudioCardProps['t']): string {
  return t('audio.unit.seconds', { value: (ms / 1000).toFixed(1) })
}

/**
 * A dBFS level with one decimal; `null` is digital silence.
 * @param db - the level.
 * @param t - conversation translator.
 * @returns the text, such as `-12.0 dBFS`.
 */
export function formatLevel(db: number | null, t: AudioCardProps['t']): string {
  return t('audio.unit.dbfs', { value: db === null ? '-∞' : db.toFixed(1) })
}

/**
 * A frequency rounded to the hertz.
 * @param hz - the frequency.
 * @param t - conversation translator.
 * @returns the text, such as `440 Hz`.
 */
export function formatHz(hz: number, t: AudioCardProps['t']): string {
  return t('audio.unit.hz', { value: String(Math.round(hz)) })
}

function segmentLabel(segment: AudioSegment, t: AudioCardProps['t']): string {
  const kind = t(`audio.kind.${segment.kind}`)
  return segment.frequencyHz === undefined ? kind : `${kind} ${formatHz(segment.frequencyHz, t)}`
}

/**
 * Percent of the card's duration, clamped to the bar.
 * @param ms - a time on the card.
 * @param durationMs - the card's duration; 0 draws nothing.
 * @returns the percent.
 */
export function percentOf(ms: number, durationMs: number): number {
  return durationMs <= 0 ? 0 : Math.min(100, Math.max(0, ms / durationMs * 100))
}

/** Levels, segment timeline and transcript of one audio tool result. */
export function AudioCard({ card, t }: AudioCardProps) {
  const { levels, segments, transcript } = card
  const end = Math.max(card.durationMs, ...(segments?.items ?? []).map(segment => segment.endMs))
  return (
    <div className={css.audio}>
      <dl className={css.facts}>
        <div className={css.fact}>
          <dt>{t('audio.duration')}</dt>
          <dd>{formatSeconds(card.durationMs, t)}</dd>
        </div>
        {levels !== undefined && (
          <>
            <div className={css.fact}>
              <dt>{t('audio.level')}</dt>
              <dd>{formatLevel(levels.rmsDb, t)}</dd>
            </div>
            <div className={css.fact}>
              <dt>{t('audio.peak')}</dt>
              <dd>{formatLevel(levels.peakDb, t)}</dd>
            </div>
            <div className={css.fact} data-alert={levels.clippedSamples > 0 || undefined}>
              <dt>{t('audio.clipped')}</dt>
              <dd>{String(levels.clippedSamples)}</dd>
            </div>
            {levels.dominantHz !== undefined && (
              <div className={css.fact}>
                <dt>{t('audio.frequency')}</dt>
                <dd>{formatHz(levels.dominantHz, t)}</dd>
              </div>
            )}
          </>
        )}
      </dl>
      {segments !== undefined && segments.items.length > 0 && (
        <>
          <span className={css.sectionLabel}>{t('audio.segments')}</span>
          <div className={css.timeline} aria-hidden>
            {segments.items.map(segment => (
              <span
                key={`${String(segment.startMs)}-${String(segment.endMs)}`}
                className={css.span}
                data-kind={segment.kind}
                style={{
                  left: `${String(percentOf(segment.startMs, end))}%`,
                  width: `${String(percentOf(segment.endMs - segment.startMs, end))}%`,
                }}
              />
            ))}
          </div>
          <ul className={css.segments}>
            {segments.items.map(segment => (
              <li key={`${String(segment.startMs)}-${String(segment.endMs)}`}>
                <span className={css.time}>{`${formatSeconds(segment.startMs, t)} – ${formatSeconds(segment.endMs, t)}`}</span>
                <span className={css.line}>{segmentLabel(segment, t)}</span>
              </li>
            ))}
          </ul>
          {segments.total > segments.items.length && (
            <span className={css.note}>{t('audio.moreSegments', { count: segments.total - segments.items.length })}</span>
          )}
        </>
      )}
      {transcript !== undefined && transcript.items.length > 0 && (
        <>
          <span className={css.sectionLabel}>{t('audio.transcript')}</span>
          <ol className={css.transcript} lang={transcript.language}>
            {transcript.items.map(line => (
              <li key={`${String(line.startMs)}-${String(line.endMs)}`}>
                <span className={css.time}>{formatSeconds(line.startMs, t)}</span>
                <span className={css.line}>{line.text}</span>
              </li>
            ))}
          </ol>
          {transcript.truncated && <span className={css.note}>{t('audio.transcriptTruncated')}</span>}
        </>
      )}
    </div>
  )
}
