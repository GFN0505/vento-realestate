import {
  CHANGE_REASON_MAX,
  type Currency,
  type EndQuote as EndQuoteData,
  moneyText,
} from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Textarea } from '@vento/ui/ui/textarea'
import { MoneyInput } from '@/components/money-input'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import type { EndDraft, EndProblems } from './end-values'
import { quoteNow } from './end-values'
import {
  deductionBasis,
  END_COPY,
  noTerms,
  noTermsLine,
  paymentsText,
  percentText,
} from './ending-words'

type Props = {
  id: string
  data: EndQuoteData
  projectName: string
  draft: EndDraft
  problems: EndProblems
  onChange: (patch: Partial<EndDraft>) => void
}

const row = 'grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 py-2.5 text-[13px]'

/**
 * The *Refund* block (board CancelSubscription, payments question 15): what was received, the one
 * deduction line with its clause, and the refund due, in the plan's currency. **Change deduction**
 * opens an amount (0 to everything received) and why; the figures move as it's typed and approvers
 * see both. Nothing received: no block (the sheet says it ends at once).
 */
export function EndQuote({ id, data, projectName, draft, problems, onChange }: Props) {
  const q = data.quote
  if (!q) return null
  const c = q.currency as Currency
  const now = quoteNow(q, draft)
  const changing = draft.changing
  return (
    <section aria-labelledby={`${id}-refund`} className="rounded-[10px] border">
      <h3
        id={`${id}-refund`}
        className="border-b px-3.5 py-2.5 font-heading font-semibold text-[15px]"
      >
        {END_COPY.refund}
      </h3>
      <dl className="flex flex-col divide-y px-3.5 tabular-nums">
        <div className={row}>
          <dt>
            Received
            <span className="block text-muted-foreground text-xs">
              {paymentsText(data.receiptCount)}
              {c !== 'NGN' && ` · ≈ ${moneyText(q.receivedNgn, 'NGN')} at each payment's rate`}
            </span>
          </dt>
          <dd className="text-right font-medium">{moneyText(q.received, c)}</dd>
        </div>
        <div className={row}>
          <dt>
            Kept
            <span className="block text-muted-foreground text-xs">
              {deductionBasis(q, now.changed)}
            </span>
          </dt>
          <dd className="text-right font-semibold text-status-rose-fg">
            − {moneyText(now.kept, c)}
          </dd>
        </div>
        <div className={cn(row, 'font-semibold text-sm')}>
          <dt>Refund due</dt>
          <dd className="text-right" aria-live="polite">
            {moneyText(now.due, c)}
          </dd>
        </div>
      </dl>
      <div className="flex flex-col gap-3 border-t px-3.5 py-3">
        {noTerms(q) && !changing && (
          <p className="text-[13px] text-muted-foreground">{noTermsLine(projectName)}</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={changing}
            aria-controls={changing ? `${id}-change` : undefined}
            onClick={() => {
              if (!changing) onChange({ changing: true, keptAmount: q.termsKept })
              requestAnimationFrame(() => document.getElementById(`${id}-keptAmount`)?.focus())
            }}
            className="w-fit max-md:h-11"
          >
            {END_COPY.changeDeduction}
          </Button>
          {changing && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onChange({ changing: false, keptAmount: '', keptReason: '' })}
              className="w-fit max-md:h-11"
            >
              {END_COPY.useTerms}
            </Button>
          )}
        </div>
        {changing && (
          <div id={`${id}-change`} className="flex flex-col gap-3">
            <LabeledField
              id={`${id}-keptAmount`}
              label="Amount to keep"
              hint={`The terms keep ${moneyText(q.termsKept, c)} (${percentText(q.termsPercent)}%).`}
              error={problems.keptAmount}
            >
              <MoneyInput
                id={`${id}-keptAmount`}
                name="keptAmount"
                currency={c}
                value={draft.keptAmount}
                onChange={(keptAmount) => onChange({ keptAmount })}
                className="sm:w-56"
                {...describedBy(`${id}-keptAmount`, problems.keptAmount, true)}
              />
            </LabeledField>
            <LabeledField
              id={`${id}-keptReason`}
              label="Note for approvers"
              hint="Why you're keeping a different amount. Needed once the amount changes."
              error={problems.keptReason}
            >
              <Textarea
                id={`${id}-keptReason`}
                name="keptReason"
                rows={2}
                maxLength={CHANGE_REASON_MAX}
                value={draft.keptReason}
                placeholder="e.g. The buyer's contract was signed before clause 9.2"
                onChange={(e) => onChange({ keptReason: e.target.value })}
                {...describedBy(`${id}-keptReason`, problems.keptReason, true)}
              />
            </LabeledField>
          </div>
        )}
      </div>
    </section>
  )
}
