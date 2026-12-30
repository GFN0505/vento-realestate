import { Link } from '@tanstack/react-router'
import type { TaxesMonth } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { ReceiptTextIcon } from 'lucide-react'
import { PeriodCard } from './period-card'
import type { TaxesSearch } from './taxes-search'
import { earlierChipText, emptyMonthText, TAXES_COPY } from './taxes-words'

type Company = TaxesMonth['companies'][number]

type Props = {
  company: Company
  /** "December 2026". */
  label: string
  /** Under All companies, each company is named. */
  named: boolean
  search: TaxesSearch
  canSeeBooks: boolean
}

const chip =
  'inline-flex min-h-11 items-center rounded-full border px-3.5 font-semibold text-[13px] tabular-nums outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8'

/**
 * One company's month: the earlier months it still has WHT to remit (rose when overdue), then one
 * card per tax office, or that nothing was kept back this month.
 */
export function CompanySection({ company: c, label, named, search, canSeeBooks }: Props) {
  const headingId = `company-${c.entityId}`
  return (
    <section
      aria-labelledby={named ? headingId : undefined}
      aria-label={named ? undefined : c.name}
      className="flex flex-col gap-3"
    >
      {named && (
        <h2 id={headingId} className="font-heading font-semibold text-lg">
          {c.name}
        </h2>
      )}
      {c.earlier.length > 0 && (
        <nav aria-label={`${TAXES_COPY.earlier} · ${c.name}`} className="flex flex-col gap-1.5">
          <p className="font-semibold text-muted-foreground text-xs uppercase tracking-wide">
            {TAXES_COPY.earlier}
          </p>
          <ul className="flex flex-wrap gap-2">
            {c.earlier.map((e) => (
              <li key={e.month}>
                <Link
                  to="/finance/taxes"
                  search={(prev) => ({ entity: prev.entity, month: e.month })}
                  preload="intent"
                  className={cn(
                    chip,
                    e.overdue
                      ? 'border-status-rose-border bg-status-rose-bg text-status-rose-fg hover:bg-status-rose-bg/70'
                      : 'border-border bg-card text-foreground hover:bg-muted',
                  )}
                >
                  {earlierChipText(e)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {c.periods.length === 0 ? (
        <div className="flex items-start gap-3 rounded-xl border border-dashed bg-card px-4 py-5 text-[13px] text-muted-foreground sm:px-5">
          <ReceiptTextIcon aria-hidden className="mt-0.5 size-5 shrink-0" strokeWidth={1.7} />
          <p className="flex flex-col gap-1">
            <span className="font-medium text-foreground">{emptyMonthText(label)}</span>
            <span>
              {TAXES_COPY.emptyHint}{' '}
              <Link
                to="/finance/bills/{-$billId}"
                search={{ entity: c.entityId }}
                preload="intent"
                className="rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
              >
                {TAXES_COPY.openBills}
              </Link>
            </span>
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {c.periods.map((p) => (
            <PeriodCard
              key={`${p.key.authority}-${p.key.state ?? ''}`}
              period={p}
              search={search}
              canSeeBooks={canSeeBooks}
            />
          ))}
        </div>
      )}
    </section>
  )
}
