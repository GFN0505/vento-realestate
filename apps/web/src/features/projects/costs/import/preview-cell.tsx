import type { BoqImportRow } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Input } from '@vento/ui/ui/input'
import { useEffect, useRef } from 'react'
import { focusAfterFix } from '@/features/import/fix-focus'
import { quantityText } from '../boq-words'
import { naira } from '../money-words'
import type { ImportFixes, RowSet } from './use-fixes'

export type Editable = 'description' | 'unit' | 'quantity' | 'rate'

/**
 * "1000.00" → "1,000"; quantities "2.50" → "2.5", money "1234.5" → "1,234.50" (whole naira lose
 * the kobo). Text that isn't a plain number stays as typed.
 */
export function cleanNumber(value: string, money = false): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value)
  if (!m) return value
  const [, sign, whole = '', fraction = ''] = m
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const rest = fraction.replace(/0+$/, '')
  if (!rest) return `${sign}${grouped}`
  return `${sign}${grouped}.${money ? rest.padEnd(2, '0') : rest}`
}

// Desktop: wide enough to read what's typed (UI review 3): unit 88, quantity 96, rate 120 px.
const WIDTH: Record<Editable, string> = {
  description: 'min-w-0',
  unit: 'md:min-w-22',
  quantity: 'md:min-w-24',
  rate: 'md:min-w-30',
}

type Props = {
  row: BoqImportRow
  field: Editable
  /** Without fixes the cell only reads (an approver looking at a waiting import). */
  fixes?: ImportFixes
  className?: string
}

/**
 * One value in the preview. A row that needs fixing, or was fixed here, has inputs; the fix is
 * sent on blur or Enter and the input is never remounted, so focus stays where the person put
 * it while the row re-evaluates (UI review 1). A cell the server read wrongly is outlined.
 */
export function PreviewCell({ row, field, fixes, className }: Props) {
  const value = row.values[field] ?? ''
  const numeric = field === 'quantity' || field === 'rate'
  const wrong = row.problems.some((p) => p.field === field && p.severity === 'error')
  const display = numeric && !wrong ? cleanNumber(value, field === 'rate') : value
  const ref = useRef<HTMLInputElement>(null)
  const sent = useRef<string | null>(null)
  // The server's answer shows in the input, unless the person is typing in it.
  useEffect(() => {
    sent.current = null
    const el = ref.current
    if (el && document.activeElement !== el) el.value = display
  }, [display])

  const editable =
    fixes !== undefined &&
    row.kind === 'item' &&
    row.status !== 'skipped' &&
    (row.status === 'needs_fix' || fixes.kept.has(row.rowNumber))
  if (!editable) {
    const shown =
      field === 'quantity' && value
        ? quantityText(value)
        : field === 'rate' && value
          ? naira(value)
          : value
    return (
      <span className={className}>{shown || <span className="text-muted-foreground">—</span>}</span>
    )
  }

  const fixer = fixes
  const pending = fixer.pending.has(row.rowNumber)
  function commit(raw: string) {
    const text = raw.trim()
    if (pending || text === display || text === sent.current) return
    sent.current = text
    void fixer.fixRow(row, { [field]: text } as RowSet, true).then(
      // Only if focus fell off the page (a control vanished): back into this row.
      (ok) => {
        if (ok) void focusAfterFix({ row: row.rowNumber, origin: null })
      },
    )
  }
  return (
    <Input
      ref={ref}
      aria-label={`${field[0]?.toUpperCase()}${field.slice(1)}, row ${row.rowNumber}`}
      aria-invalid={wrong || undefined}
      defaultValue={display}
      inputMode={numeric ? 'decimal' : undefined}
      autoComplete="off"
      // Read-only, not disabled, while its fix is on the way: focus stays where it was (C5).
      readOnly={pending}
      aria-busy={pending || undefined}
      className={cn(
        'h-9 max-md:h-11 md:h-9',
        WIDTH[field],
        numeric && 'text-right tabular-nums',
        className,
      )}
      onBlur={(e) => {
        const el = e.currentTarget
        // What was typed came back cleaned ("1234.50" → "1,234.50"): show that, send nothing.
        if (
          numeric &&
          el.value.trim() !== display &&
          cleanNumber(el.value.trim(), field === 'rate') === display
        ) {
          el.value = display
          return
        }
        commit(el.value)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit(e.currentTarget.value)
      }}
    />
  )
}
