/** Two or more options in one capsule, of which exactly one is on. Arrow keys move the choice, as in any radio group. */
import { useRef } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import css from './SegmentedChoice.module.css'

/** One option of a {@link SegmentedChoice}. */
export interface SegmentedOption<T extends string> {
  readonly value: T
  /** Text of the option; with an icon it is its accessible name and tooltip. */
  readonly label: string
  readonly icon?: ReactNode
}

/**
 * Render the options.
 * @param props.label - localized name of the group.
 * @param props.value - option that is on.
 * @param props.options - options in display order.
 * @param props.onChange - called with the option the user picks.
 * @returns the radio group.
 */
export function SegmentedChoice<T extends string>({ label, value, options, onChange }: {
  readonly label: string
  readonly value: T
  readonly options: readonly SegmentedOption<T>[]
  readonly onChange: (value: T) => void
}): ReactNode {
  const group = useRef<HTMLDivElement>(null)
  const move = (event: KeyboardEvent): void => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const index = (options.findIndex(option => option.value === value) + step + options.length) % options.length
    onChange((options[index] as SegmentedOption<T>).value)
    group.current?.querySelectorAll('button')[index]?.focus()
  }
  return (
    <div ref={group} role="radiogroup" aria-label={label} className={css.group} onKeyDown={move}>
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          aria-label={option.icon === undefined ? undefined : option.label}
          title={option.icon === undefined ? undefined : option.label}
          tabIndex={option.value === value ? 0 : -1}
          className={css.option}
          onClick={() => { onChange(option.value) }}
        >
          {option.icon ?? option.label}
        </button>
      ))}
    </div>
  )
}
