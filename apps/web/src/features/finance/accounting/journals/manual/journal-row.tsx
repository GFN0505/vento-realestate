import { Combobox } from '@vento/ui/components/combobox'
import { FieldError } from '@vento/ui/ui/field'
import type { ReactNode } from 'react'
import { MoneyInput } from '@/components/money-input'
import { describedBy } from '@/features/sales/form-parts'
import { accountGroups } from '../../lines/line-accounts'
import { lineFieldId } from '../../lines/line-fields'
import type { LineValues } from '../../lines/line-values'
import { lineFormId } from './journal-values'
import { JOURNAL_COPY, lineName } from './journal-words'
import { detailsCount, LineDetails, LineRate } from './line-details'
import { DetailsToggle, LineMenu } from './line-menu'
import type { LineProps } from './line-props'

/** The table's columns: # · Account · Debit · Credit · Details · ⋯ (plan §7, lg and up). */
export const ROW_GRID =
  'grid grid-cols-[2rem_minmax(0,1fr)_10.5rem_10.5rem_2.75rem_2.75rem] gap-x-2'

/** A labelled cell: the label for screen readers, the error under it. */
function Cell({
  id,
  label,
  error,
  children,
}: {
  id: string
  label: string
  error?: string
  children: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      {children}
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </div>
  )
}

/**
 * One line on a computer: the account by code or name, then Debit and Credit (typing one clears
 * the other; a foreign bank account's are in its currency), Details and ⋯. The rate and details
 * open under it across the row.
 */
export function JournalRow({ line, position, problems, ctx, form, canRemove }: LineProps) {
  const formId = lineFormId(line.key)
  const id = (key: string) => lineFieldId(key, formId)
  const account = ctx.accountOf(line.accountId)
  const currency = account?.currency ?? 'NGN'
  const set = (patch: Partial<LineValues>) => form.setLine(line.key, patch)
  const name = lineName(position)
  const side = (s: LineValues['side']) => {
    const active = line.side === s
    const key = active ? 'amount' : s
    const error = active ? problems.amount : undefined
    const words = currency === 'NGN' ? `${name} ${s}` : `${name} ${s} in ${currency}`
    return (
      <Cell id={id(key)} label={words} error={error}>
        <MoneyInput
          id={id(key)}
          name={s}
          autoComplete="off"
          {...describedBy(id(key), error)}
          currency={currency}
          value={active ? line.amount : ''}
          onChange={(amount) => set(amount || active ? { side: s, amount } : {})}
          className="h-11 md:h-11 text-right tabular-nums"
        />
      </Cell>
    )
  }
  return (
    <fieldset aria-label={name} className="flex min-w-0 flex-col gap-3 py-2.5">
      <div className={`${ROW_GRID} items-start`}>
        <span aria-hidden className="pt-3 text-right text-muted-foreground text-sm tabular-nums">
          {position}
        </span>
        <Cell id={id('accountId')} label={`${name} account`} error={problems.accountId}>
          <Combobox
            id={id('accountId')}
            name="accountId"
            {...describedBy(id('accountId'), problems.accountId)}
            value={line.accountId}
            onChange={(accountId) => form.pickAccount(line.key, accountId)}
            groups={accountGroups(ctx.accounts ?? [])}
            loading={!ctx.noCompany && !ctx.accounts}
            disabled={ctx.noCompany}
            loadingText="Loading accounts…"
            placeholder={ctx.noCompany ? JOURNAL_COPY.pickCompanyFirst : 'Pick an account'}
            valueLabel={ctx.labelOf(line.accountId)}
            searchLabel="Search accounts"
            searchPlaceholder="Code or name"
            emptyText={ctx.accountsFailed ? JOURNAL_COPY.accountsError : 'No account matches.'}
          />
        </Cell>
        {side('debit')}
        {side('credit')}
        <DetailsToggle
          compact
          open={line.details}
          count={detailsCount(line)}
          controls={`${formId}-details`}
          onToggle={() => form.setLine(line.key, { details: !line.details })}
        />
        <LineMenu
          position={position}
          canRemove={canRemove}
          onRemove={() => form.removeLine(line.key, ctx.labelOf(line.accountId) ?? null)}
        />
      </div>
      {(account?.currency || line.details) && (
        <div id={`${formId}-details`} className="@container ml-10 mr-[6.25rem] flex flex-col gap-4">
          <LineRate
            line={line}
            account={account}
            problems={problems}
            set={set}
            entryOn={ctx.entryOn}
          />
          {line.details && (
            <LineDetails
              line={line}
              account={account}
              entityId={ctx.entityId}
              problems={problems}
              set={set}
            />
          )}
        </div>
      )}
    </fieldset>
  )
}
