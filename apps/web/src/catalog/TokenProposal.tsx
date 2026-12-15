import { Button, Pill, Tag } from '@eddym06/traceagent-client-ui-primitives'
import css from './TokenProposal.module.css'
import type { TokenProposalCopy } from './locales.ts'

type Variant = 'current' | 'mono' | 'silver'

const VARIANT_CLASS: Record<Variant, string | undefined> = {
  current: undefined,
  mono: css.mono,
  silver: css.silver,
}

const INK_VARS = ['--ta-ink', '--ta-ink-2', '--ta-ink-3', '--ta-ink-4'] as const

/**
 * One column of the comparison. Every column renders the same markup; the proposed columns
 * redefine the `--ta-*` tokens in its own scope, so the real primitives inside it pick them up.
 * @param props - Column variant and its copy.
 * @returns the column.
 */
function ProposalColumn(props: { readonly variant: Variant; readonly copy: TokenProposalCopy }) {
  const { variant, copy } = props
  return (
    <div
      className={[css.column, variant === 'current' ? undefined : css.proposed, VARIANT_CLASS[variant]].filter(Boolean).join(' ')}
      data-token-variant={variant}
    >
      <h3 className={css.columnTitle}>{copy.columns[variant]}</h3>

      <div className={css.block}>
        <h4 className={css.blockTitle}>{copy.inkTitle}</h4>
        {INK_VARS.map((name, index) => (
          <div key={name} className={css.inkRow}>
            <span className={css.inkSwatch} style={{ background: `var(${name})` }} />
            <span className={css.inkSample} style={{ color: `var(${name})` }}>{copy.inkSample}</span>
            <span className={css.inkLabel}>{copy.inkLevels[index]} · <code>{name}</code></span>
          </div>
        ))}
      </div>

      <div className={css.block}>
        <h4 className={css.blockTitle}>{copy.turnTitle}</h4>
        <div className={css.turn}>
          <div className={css.turnHead}>
            <span className={css.turnRequest}>{copy.turnRequest}</span>
            <span className={css.turnMeta}>{copy.turnMeta}</span>
          </div>
          {copy.toolRows.map(([target, time], index) => {
            const live = index === 3
            const label = [copy.toolRead, copy.toolEdit, copy.toolRun, copy.toolRunning][index]
            return (
              <div key={`${index}-${target}`} className={css.tool} data-live={live ? '' : undefined}>
                <span className={live ? css.liveDot : css.toolDot} />
                {label}
                <span className={css.toolPath}>{target}</span>
                <span className={css.toolTime}>{time}</span>
              </div>
            )
          })}
          <p className={css.turnBody}>{copy.turnBody}</p>
        </div>
      </div>

      <div className={css.block}>
        <h4 className={css.blockTitle}>{copy.controlsTitle}</h4>
        <div className={css.row}>
          <Button variant="primary">{copy.primary}</Button>
          <Button variant="outline">{copy.secondary}</Button>
          <Pill active>{copy.selectedRow}</Pill>
          <Tag tone="info">{copy.toolRunning}</Tag>
        </div>
        <div className={css.list}>
          <div className={css.listRow} data-selected="">{copy.selectedRow}</div>
          <div className={css.listRow}>{copy.idleRow}</div>
          <div className={css.listRow} data-focus="">{copy.focusSample}</div>
        </div>
      </div>

      <div className={css.block}>
        <h4 className={css.blockTitle}>{copy.typeTitle}</h4>
        <p className={css.typeHeading}>{copy.typeHeading}</p>
        <p className={css.typeBody}>{copy.typeBody}</p>
        <code className={css.typeCode}>{copy.typeCode}</code>
      </div>

      <div className={css.block}>
        <h4 className={css.blockTitle}>{copy.shapeTitle}</h4>
        <div className={css.row}>
          <span className={css.radius} data-r="sm">{copy.radiusLabels[0]}</span>
          <span className={css.radius} data-r="md">{copy.radiusLabels[1]}</span>
          <span className={css.radius} data-r="lg">{copy.radiusLabels[2]}</span>
          <span className={css.radius} data-r="xl">{copy.radiusLabels[3]}</span>
        </div>
        <div className={css.card}>{copy.elevationCard}</div>
      </div>
    </div>
  )
}

/**
 * Side-by-side comparison of the current `--ta-*` tokens and two proposed refinements,
 * rendered in the `?catalog` page.
 * @param props - The comparison copy.
 * @returns the comparison grid.
 */
export function TokenProposal(props: { readonly copy: TokenProposalCopy }) {
  return (
    <>
      <p className={css.intro}>{props.copy.intro}</p>
      <p className={css.note}>{props.copy.hcNote}</p>
      <div className={css.grid}>
        <ProposalColumn variant="current" copy={props.copy} />
        <ProposalColumn variant="mono" copy={props.copy} />
        <ProposalColumn variant="silver" copy={props.copy} />
      </div>
    </>
  )
}
