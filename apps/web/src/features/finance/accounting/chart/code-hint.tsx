import { FieldDescription, FieldError } from '@vento/ui/ui/field'
import { nextFreeCode, usedBy } from './code-defaults'

type Props = {
  id: string
  code: string
  /** Every code in the chart; undefined until it has loaded (no guesses before then). */
  chart: readonly { code: string; name: string }[] | undefined
  /** Code's error, if any: shown here, with the next free code still offered under it. */
  error: string | undefined
  onUse: (code: string) => void
}

/**
 * Under Code, two lines reserved so Name never moves: what the first digit means before anything
 * is typed, then the next free code in the range typed, with **Use 6150**. With an error (a taken
 * or out-of-range code) the error comes first and **Use** stays.
 */
export function CodeHint({ id, code, chart, error, onUse }: Props) {
  const typed = code.trim()
  const taken = new Set(chart?.map((a) => a.code))
  const free = chart && typed !== '' ? nextFreeCode(typed, taken) : null
  const owner = chart && typed.length === 4 ? usedBy(typed, chart) : null
  const use = free && free !== typed ? <UseCode free={free} onUse={onUse} /> : null
  if (error) {
    return (
      <div className="flex min-h-10 flex-col gap-0.5">
        <FieldError id={`${id}-error`}>{error}</FieldError>
        {use && (
          <FieldDescription id={`${id}-free`} className="tabular-nums">
            {free} is free. {use}
          </FieldDescription>
        )}
      </div>
    )
  }
  return (
    <FieldDescription id={`${id}-free`} aria-live="polite" className="min-h-10">
      {typed === '' || !chart ? (
        'The first digit sets the class: 1 assets, 2 liabilities, 3 equity, 4 income, 5 to 8 costs.'
      ) : free === typed ? (
        <span className="tabular-nums">{typed} is free</span>
      ) : free ? (
        <span className="tabular-nums">
          {owner ? `${typed} is used by ${owner}. ` : ''}
          {free} is free. {use}
        </span>
      ) : owner ? (
        `${typed} is used by ${owner}.`
      ) : null}
    </FieldDescription>
  )
}

function UseCode({ free, onUse }: { free: string; onUse: (code: string) => void }) {
  return (
    <button
      type="button"
      // Code keeps focus until the click lands, so nothing under it changes before it arrives.
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => onUse(free)}
      className="rounded-sm font-semibold text-primary underline-offset-2 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center"
    >
      Use {free}
    </button>
  )
}
