import type { RegisterRow } from '@vento/shared'
import { InfoIcon } from 'lucide-react'
import { READ_AS } from './register-fixes'
import { REGISTER_COPY } from './register-words'

/**
 * How short amounts were read, once for the page rather than on every row (design review):
 * "Short amounts are read in full, like 85m as ₦85,000,000.00." The rows show what was read.
 */
export function readAsLine(rows: readonly RegisterRow[]): string | null {
  const first = rows.flatMap((r) => r.problems).find((p) => p.code === 'money_read_as')
  if (!first) {
    return rows.some((r) => r.problems.some((p) => READ_AS.has(p.code)))
      ? 'Amounts are rounded to the kobo.'
      : null
  }
  return `Short amounts are read in full, like ${first.message.replace(/^Read /, '')}.`
}

/** Vento Real Estate's rounding: a line on desktop, behind a disclosure on phones. */
export function RoundingNote({ phone }: { phone: boolean }) {
  if (!phone) return <p className="text-muted-foreground text-xs">{REGISTER_COPY.rounding}</p>
  return (
    <details className="group text-muted-foreground text-xs">
      <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 rounded-sm font-medium outline-hidden focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid [&::-webkit-details-marker]:hidden">
        <InfoIcon aria-hidden className="size-3.5" />
        How instalments are rounded
      </summary>
      <p className="pb-1">{REGISTER_COPY.rounding}</p>
    </details>
  )
}
