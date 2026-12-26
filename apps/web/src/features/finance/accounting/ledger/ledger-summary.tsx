import { ACCOUNT_OFF_IN_COMPANY, type AccountLedger, moneyText } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import {
  balanceText,
  closingLabel,
  crossesYearText,
  currencyBalanceText,
  LEDGER_COPY,
  openingLabel,
  rolls,
} from './ledger-words'

type Props = { data: AccountLedger; fyStartMonth: number; retained: boolean }

/**
 * The period's figures: "Opening at 1 Dec 2026 ₦150,000,000.00 Dr" · Debits · Credits ·
 * "Closing at 25 Dec 2026 …". A foreign bank account's own adds its currency under. One column on
 * a narrow page, two from 28rem, four from 56rem.
 */
export function LedgerSummary({ data, fyStartMonth, retained }: Props) {
  const crossing = rolls(data.account.class, retained)
    ? crossesYearText(data.from, data.to, fyStartMonth)
    : null
  return (
    <section aria-label="Period figures" className="@container flex flex-col gap-2">
      {!data.account.on && (
        <div>
          <StatusBadge tone="slate">{ACCOUNT_OFF_IN_COMPANY}</StatusBadge>
        </div>
      )}
      {/* One column on a narrow page, two from 28rem, four from 56rem: ₦99,999,999,999.99 Dr
          fits its cell on one line at every step. */}
      <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border bg-border @md:grid-cols-2 @4xl:grid-cols-4">
        <Figure
          label={openingLabel(data.from)}
          value={balanceText(data.opening.ngn)}
          under={currencyBalanceText(data.opening)}
        />
        <Figure label={LEDGER_COPY.debits} value={moneyText(data.debits, 'NGN')} />
        <Figure label={LEDGER_COPY.credits} value={moneyText(data.credits, 'NGN')} />
        <Figure
          label={closingLabel(data.to)}
          value={balanceText(data.closing.ngn)}
          under={currencyBalanceText(data.closing)}
        />
      </dl>
      {crossing && <p className="text-muted-foreground text-xs">{crossing}</p>}
    </section>
  )
}

function Figure({ label, value, under }: { label: string; value: string; under?: string | null }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 bg-card px-3.5 py-3 sm:px-4">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="whitespace-nowrap font-heading font-semibold text-[15px] tabular-nums">
        {value}
        {under && (
          <span className="block font-sans font-normal text-muted-foreground text-xs">{under}</span>
        )}
      </dd>
    </div>
  )
}
