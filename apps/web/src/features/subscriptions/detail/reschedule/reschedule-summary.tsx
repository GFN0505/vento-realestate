import { type Currency, displayAmountNgn, moneyText, type RescheduleTotals } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { SHEET_COPY, W } from './reschedule-words'

/** "Monthly ₦4,200,000.00 → ₦2,450,000.00" → ["Monthly", "₦4,200,000.00 → ₦2,450,000.00"]. */
export function splitLabel(line: string): [string, string] {
  const at = line.search(/ [^A-Za-z ]/)
  return at < 0 ? [line, ''] : [line.slice(0, at), line.slice(at + 1)]
}

const heading = 'font-heading font-semibold text-[15px]'

type Row = { label: string; value: string; approx?: string }

/**
 * The shared summary lines as rows, with "· unchanged" when the monthly amount stays the same and,
 * on a foreign plan, the muted "≈ ₦" under Monthly and Balance at the sale's rate.
 */
export function summaryRows(t: RescheduleTotals, cur: Currency, rate: string | null): Row[] {
  const [monthly, ends, balance] = W.summary(t, cur).map(splitLabel)
  const naira = (a: string) => (rate && cur !== 'NGN' ? displayAmountNgn(a, rate) : null)
  const same = t.oldMonthly === t.regular
  const oldNgn = naira(t.oldMonthly)
  const newNgn = naira(t.regular)
  const rows: Row[] = [
    {
      label: monthly?.[0] ?? '',
      value: same ? `${moneyText(t.regular, cur)} · unchanged` : (monthly?.[1] ?? ''),
      approx:
        oldNgn && newNgn
          ? same
            ? W.approx(newNgn)
            : `${W.approx(oldNgn)} → ${W.approx(newNgn).slice(2)}`
          : undefined,
    },
    { label: ends?.[0] ?? '', value: ends?.[1] ?? '' },
    {
      label: balance?.[0] ?? '',
      value: balance?.[1] ?? '',
      approx: cur !== 'NGN' && t.balanceNgn ? W.approx(t.balanceNgn) : undefined,
    },
  ]
  return rows
}

/**
 * *Old → new* (the mobile board's card, first on phones): Monthly, Ends and "Balance stays", then
 * "No interest or charges are added." It follows what's typed, so it's read out politely.
 */
export function RescheduleSummary({
  id,
  totals,
  currency,
  rate,
  className,
}: {
  id: string
  totals: RescheduleTotals | null
  currency: Currency
  /** NGN per unit at the sale's rate, for the "≈ ₦"; null for naira. */
  rate: string | null
  className?: string
}) {
  return (
    <section aria-labelledby={`${id}-summary`} className={cn('flex flex-col gap-2', className)}>
      <h3 id={`${id}-summary`} className={heading}>
        {SHEET_COPY.summary}
      </h3>
      <div className="rounded-[12px] border bg-card px-3.5">
        <dl aria-live="polite" className="divide-y text-[13px]">
          {(totals ? summaryRows(totals, currency, rate) : PLACEHOLDER).map((r) => (
            <div key={r.label} className="flex justify-between gap-3 py-2.5">
              <dt className="text-muted-foreground">{r.label}</dt>
              <dd className="flex flex-col items-end text-right font-semibold tabular-nums">
                {r.value}
                {r.approx && (
                  <span className="font-normal text-muted-foreground text-xs">{r.approx}</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="text-muted-foreground text-xs">{W.noCharges}</p>
    </section>
  )
}

/** Before a first valid entry: the rows keep their place (no layout shift). */
const PLACEHOLDER: Row[] = [
  { label: 'Monthly', value: '—' },
  { label: 'Ends', value: '—' },
  { label: 'Balance stays', value: '—' },
]

/** *What stays and moves*: each spec line only when it applies; nothing when none does. */
export function RescheduleStays({
  id,
  totals,
  currency,
}: {
  id: string
  totals: RescheduleTotals | null
  currency: Currency
}) {
  const lines = totals ? W.stays(totals, currency) : []
  if (lines.length === 0) return null
  return (
    <section aria-labelledby={`${id}-stays`} className="flex flex-col gap-2">
      <h3 id={`${id}-stays`} className={heading}>
        {SHEET_COPY.stays}
      </h3>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-[13px]">
        {lines.map((line) => (
          <li key={line} className="text-pretty">
            {line}
          </li>
        ))}
      </ul>
    </section>
  )
}
