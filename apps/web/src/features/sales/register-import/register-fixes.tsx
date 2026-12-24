import { countryByCode, type RegisterRow, type RegisterRowFix } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { todayInLagos } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Input } from '@vento/ui/ui/input'
import { useState } from 'react'
import { focusAfterFix } from '@/features/import/fix-focus'
import type { RegisterFixes } from './use-register-fixes'

export type Area = { id: string; name: string }

type Props = { row: RegisterRow; areas: readonly Area[]; fixes: RegisterFixes }

const BUSY = 'aria-disabled:opacity-60 max-md:h-11 md:text-sm'
/** A ghost button first on its line lines its label up with the text above. */
const GHOST = `${BUSY} first:-ml-3`
const has = (row: RegisterRow, code: string) => row.problems.some((p) => p.code === code)

/**
 * How an amount was read: said once under the preview's strip (the row shows the amount read),
 * not on every row.
 */
export const READ_AS = new Set(['money_read_as', 'money_rounded'])

/**
 * Problems the row says in words: errors, and notes that change what's imported. The buyer
 * match shows as the buyer cell's chip; how amounts were read, once above the rows.
 */
export function shownProblems(row: RegisterRow) {
  const list = row.problems.filter((p) => p.code !== 'buyer_match' && !READ_AS.has(p.code))
  // A skipped row drops its errors: its cells won't be imported. Notes stay.
  return row.status === 'skipped' ? list.filter((p) => p.severity !== 'error') : list
}

/** Whether a row has anything to say or offer under it. */
export function hasFixes(row: RegisterRow, kept: boolean): boolean {
  return shownProblems(row).length > 0 || row.status !== 'ready' || kept
}

/**
 * A row's problems in words and its quick fixes (plan §6): a time zone for a country with
 * several, one of the project's blocks or Leave blank, a paid-as-at date, Skip row or Include
 * row. An unknown type is fixed for every row at once in its banner. Each fix is a server call;
 * focus lands on what replaced the control pressed, or the next row that needs a fix.
 */
export function RowFixes({ row, areas, fixes }: Props) {
  const [asAt, setAsAt] = useState('')
  const busy = fixes.pending.has(row.rowNumber)
  const kept = fixes.kept.has(row.rowNumber)
  const skipped = row.status === 'skipped'
  const lock = { 'aria-disabled': busy || undefined, 'aria-busy': busy || undefined }
  const zones = has(row, 'time_zone_needed') ? (countryByCode(row.buyer?.country)?.zones ?? []) : []
  const block = has(row, 'block_unknown')
  const needsAsAt = has(row, 'as_at_missing')

  async function fix(set: RegisterRowFix, how: { next?: string; onward?: boolean } = {}) {
    if (busy) return
    const origin = document.activeElement
    if (await fixes.fixRow(row, set)) {
      await focusAfterFix({ row: row.rowNumber, origin, prefer: how.next, onward: how.onward })
    }
  }

  const problems = shownProblems(row)
  const n = row.rowNumber
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {problems.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-sm">
          {problems.map((p) => (
            <li
              key={`${p.field}-${p.code}`}
              className={cn(
                p.severity === 'error' ? 'text-status-amber-fg' : 'text-muted-foreground',
              )}
            >
              {p.message}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!skipped && zones.length > 1 && (
          <NativeSelect
            aria-label={`Time zone for row ${n}`}
            value=""
            {...lock}
            className="h-9 max-md:h-11 md:h-9"
            onChange={(e) =>
              e.target.value && void fix({ kind: 'timeZone', tz: e.target.value }, { onward: true })
            }
          >
            <option value="">Pick a time zone</option>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z.replace(/^[^/]+\//, '').replaceAll('_', ' ')}
              </option>
            ))}
          </NativeSelect>
        )}
        {!skipped && block && (
          <NativeSelect
            aria-label={`Block for row ${n}`}
            value=""
            {...lock}
            className="h-9 max-md:h-11 md:h-9"
            onChange={(e) => {
              const v = e.target.value
              if (v) void fix({ kind: 'block', areaId: v === 'blank' ? null : v }, { onward: true })
            }}
          >
            <option value="">Pick a block</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
            <option value="blank">Leave blank</option>
          </NativeSelect>
        )}
        {!skipped && needsAsAt && (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (asAt) void fix({ kind: 'asAt', date: asAt }, { onward: true })
            }}
          >
            <Input
              type="date"
              aria-label={`Paid as at, row ${n}`}
              value={asAt}
              max={todayInLagos()}
              onChange={(e) => setAsAt(e.target.value)}
              className="h-9 w-40 max-md:h-11"
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              {...lock}
              disabled={!asAt}
              className={BUSY}
            >
              Use date
            </Button>
          </form>
        )}
        {(row.status === 'needs_fix' || (row.status === 'ready' && kept)) && (
          <Button
            data-fix="Skip row"
            aria-label={`Skip row ${n}`}
            variant="ghost"
            size="sm"
            {...lock}
            className={GHOST}
            onClick={() => void fix({ kind: 'skip' }, { next: 'Include row' })}
          >
            Skip row
          </Button>
        )}
        {skipped && (
          <Button
            data-fix="Include row"
            aria-label={`Include row ${n}`}
            variant="ghost"
            size="sm"
            {...lock}
            className={GHOST}
            onClick={() => void fix({ kind: 'unskip' }, { next: 'Skip row' })}
          >
            Include row
          </Button>
        )}
      </div>
    </div>
  )
}
