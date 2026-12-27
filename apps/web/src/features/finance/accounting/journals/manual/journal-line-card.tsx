import { AccountAmountFields } from '../../lines/line-fields'
import type { LineValues } from '../../lines/line-values'
import { lineFormId } from './journal-values'
import { JOURNAL_COPY, lineName } from './journal-words'
import { detailsCount, LineDetails, LineRate } from './line-details'
import { DetailsToggle, LineMenu } from './line-menu'
import type { LineProps } from './line-props'

/**
 * One line on a phone or tablet (plan §7): a card with the account, a Debit | Credit choice and
 * one amount, the rate for a foreign bank account, and Details folded. Every target is 44 px.
 */
export function JournalLineCard({ line, position, problems, ctx, form, canRemove }: LineProps) {
  const formId = lineFormId(line.key)
  const account = ctx.accountOf(line.accountId)
  const set = (patch: Partial<LineValues>) =>
    patch.accountId !== undefined
      ? form.pickAccount(line.key, patch.accountId)
      : form.setLine(line.key, patch)
  const name = lineName(position)
  return (
    <fieldset
      aria-labelledby={`${formId}-name`}
      className="@container flex min-w-0 flex-col gap-4 rounded-[12px] border bg-card p-3.5"
    >
      <div className="-my-1.5 -mr-1.5 flex items-center justify-between gap-2">
        <h3 id={`${formId}-name`} className="font-semibold text-sm">
          {name}
        </h3>
        <LineMenu
          position={position}
          canRemove={canRemove}
          onRemove={() => form.removeLine(line.key, ctx.labelOf(line.accountId) ?? null)}
        />
      </div>
      <AccountAmountFields
        values={line}
        set={set}
        problems={problems}
        accounts={ctx.noCompany ? [] : ctx.accounts}
        account={account}
        formId={formId}
        // Said while picking; once an account is chosen it is only noise on every card.
        accountHint={line.accountId ? '' : ctx.accountHint}
        valueLabel={ctx.labelOf(line.accountId)}
        emptyText={ctx.accountsFailed ? JOURNAL_COPY.accountsError : undefined}
      />
      <LineRate line={line} account={account} problems={problems} set={set} entryOn={ctx.entryOn} />
      <DetailsToggle
        open={line.details}
        count={detailsCount(line)}
        controls={`${formId}-details`}
        onToggle={() => form.setLine(line.key, { details: !line.details })}
      />
      {line.details && (
        <div id={`${formId}-details`}>
          <LineDetails
            line={line}
            account={account}
            entityId={ctx.entityId}
            problems={problems}
            set={set}
          />
        </div>
      )}
    </fieldset>
  )
}
