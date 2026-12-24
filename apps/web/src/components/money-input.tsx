import { cn } from '@vento/ui/lib/utils'
import { Input } from '@vento/ui/ui/input'
import { type ComponentProps, type Ref, useId, useLayoutEffect, useRef } from 'react'

/*
 * A naira amount (design-system MoneyInput). The value is a decimal string ("840000000.50"),
 * never a number: what's shown is that string with thousands commas, and every edit hands back
 * the string without them. Naira unless `currency` says otherwise (a plan in pounds, dollars or
 * euros: the New subscription flow's deposit).
 */

const SYMBOLS = { NGN: '₦', USD: '$', GBP: '£', EUR: '€' } as const
const NAMES = { NGN: 'in naira', USD: 'in US dollars', GBP: 'in pounds', EUR: 'in euros' } as const

/** "₦1,250,000.5" → "1250000.5": digits and one point, at most 2 decimals. Never rounds. */
export function cleanMoneyText(text: string): string {
  const kept = text.replace(/[^\d.]/g, '')
  const point = kept.indexOf('.')
  if (point === -1) return stripZeros(kept)
  const whole = stripZeros(kept.slice(0, point))
  const fraction = kept
    .slice(point + 1)
    .replace(/\./g, '')
    .slice(0, 2)
  return `${whole || '0'}.${fraction}`
}

/**
 * Why typed or pasted text can't be an amount as it stands, or null. Refused rather than cleaned
 * (review, PR 7): "1.000.000,50" quietly read as 1,000,000.00 would record the wrong money.
 */
export function moneyTextProblem(text: string): string | null {
  const points = (text.match(/\./g) ?? []).length
  if (points > 1) return 'Use one decimal point, like 1,000,000.50'
  const point = text.indexOf('.')
  if (point !== -1 && text.slice(point + 1).includes(',')) {
    return 'Use commas only for thousands, before the point, like 1,000,000.50'
  }
  if (point === -1 && /,\d{1,2}$/.test(text.trim())) {
    return 'Use a point for kobo and cents, like 1,000,000.50'
  }
  if (point !== -1 && text.slice(point + 1).replace(/\D/g, '').length > 2) {
    return 'Enter at most 2 decimal places'
  }
  return null
}

/** Leading zeros go ("007" → "7"), but a lone "0" stays. */
const stripZeros = (digits: string) => digits.replace(/^0+(?=\d)/, '')

/** "1250000.5" → "1,250,000.5", as typed (no padding to 2 decimals while editing). */
export function groupMoneyText(clean: string): string {
  const [whole = '', fraction] = clean.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return fraction === undefined ? grouped : `${grouped}.${fraction}`
}

/** How many digits (and the point) sit before `caret` in `text`: the caret survives regrouping. */
function significantBefore(text: string, caret: number): number {
  return text.slice(0, caret).replace(/[^\d.]/g, '').length
}

function caretAfter(text: string, count: number): number {
  if (count === 0) return 0
  let seen = 0
  for (let i = 0; i < text.length; i += 1) {
    if (/[\d.]/.test(text.charAt(i))) seen += 1
    if (seen === count) return i + 1
  }
  return text.length
}

type Props = Omit<
  ComponentProps<'input'>,
  'value' | 'onChange' | 'type' | 'defaultValue' | 'ref'
> & {
  /** The decimal string, '' for none. */
  value: string
  onChange: (value: string) => void
  /** e.g. react-hook-form's `field.ref`, so a failed submit can focus it. */
  ref?: Ref<HTMLInputElement>
  currency?: keyof typeof SYMBOLS
  /**
   * Told why an edit was refused (two points, a comma after the point, a third decimal), or null
   * once an edit is taken. A refused edit leaves the value as it was, never a cleaned guess.
   */
  onRefuse?: (problem: string | null) => void
}

export function MoneyInput({
  value,
  onChange,
  className,
  ref: outer,
  currency = 'NGN',
  onRefuse,
  'aria-describedby': describedBy,
  ...props
}: Props) {
  const currencyId = useId()
  const ref = useRef<HTMLInputElement | null>(null)
  const setRef = (node: HTMLInputElement | null) => {
    ref.current = node
    if (typeof outer === 'function') outer(node)
    else if (outer) outer.current = node
  }
  // Where the caret should land after the next render, counted in digits.
  const pendingCaret = useRef<number | null>(null)
  const shown = groupMoneyText(value)

  useLayoutEffect(() => {
    const input = ref.current
    const count = pendingCaret.current
    if (!input || count === null || document.activeElement !== input) return
    pendingCaret.current = null
    const at = caretAfter(shown, count)
    input.setSelectionRange(at, at)
  }, [shown])

  return (
    <div className="relative">
      <span
        aria-hidden
        className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 text-muted-foreground text-sm"
      >
        {SYMBOLS[currency]}
      </span>
      <Input
        ref={setRef}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        value={shown}
        aria-describedby={describedBy ? `${currencyId} ${describedBy}` : currencyId}
        onChange={(event) => {
          const input = event.currentTarget
          const problem = moneyTextProblem(input.value)
          if (problem) {
            // Refused, not merged or cut: the value stays and the caret stays put.
            pendingCaret.current = null
            const at = Math.max(0, (input.selectionStart ?? 1) - 1)
            window.requestAnimationFrame(() => input.setSelectionRange(at, at))
            onRefuse?.(problem)
            return
          }
          onRefuse?.(null)
          const clean = cleanMoneyText(input.value)
          const before = significantBefore(input.value, input.selectionStart ?? 0)
          // A leading point gains a "0" in front ("." → "0."), so the caret moves one further.
          const gained = /^[^\d.]*\./.test(input.value) && before > 0 ? 1 : 0
          pendingCaret.current = before + gained
          onChange(clean)
        }}
        className={cn('pl-7 tabular-nums', className)}
        {...props}
      />
      <span id={currencyId} className="sr-only">
        {NAMES[currency]}
      </span>
    </div>
  )
}
