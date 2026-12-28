import type { RefObject } from 'react'
import { ReasonField } from './lock-fields'
import { LockManyCompany } from './lock-many-company'
import { OVERVIEW_COPY, reasonForText } from './overview-words'
import type { LockManyPlan } from './use-lock-many'

type Props = {
  id: string
  plan: LockManyPlan
  reason: string
  fieldError: string | null
  reasonRef: RefObject<HTMLTextAreaElement | null>
  onReason: (reason: string) => void
  onSubmit: () => void
}

/**
 * The Lock many form (plan §7): each company it will lock with what locking it means (its open
 * items, waiting journals, where late deliveries go), the ones it won't with why, how a month
 * comes back, and one reason when any has open items.
 */
export function LockManyBody({ id, plan, ...field }: Props) {
  const withOpen = plan.lock.filter((l) => l.list.open > 0).map((l) => l.row.companyName)
  return (
    <form
      id={`${id}-form`}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        field.onSubmit()
      }}
      className="flex flex-col gap-5 text-[13px]"
    >
      {plan.lock.length > 0 && (
        <section aria-labelledby={`${id}-lock`} className="flex flex-col gap-1.5">
          <h3
            id={`${id}-lock`}
            className="font-semibold text-xs uppercase tracking-wide text-muted-foreground"
          >
            {OVERVIEW_COPY.toLock}
          </h3>
          <ul aria-labelledby={`${id}-lock`} className="flex flex-col divide-y">
            {plan.lock.map((item) => (
              <LockManyCompany key={item.row.entityId} item={item} />
            ))}
          </ul>
        </section>
      )}
      {plan.skip.length > 0 && (
        <section aria-labelledby={`${id}-skip`} className="flex flex-col gap-1.5">
          <h3
            id={`${id}-skip`}
            className="font-semibold text-xs uppercase tracking-wide text-muted-foreground"
          >
            {OVERVIEW_COPY.skipped}
          </h3>
          <ul aria-labelledby={`${id}-skip`} className="flex flex-col divide-y">
            {plan.skip.map(({ row, why }) => (
              <li key={row.entityId} className="flex flex-col py-2">
                <span className="font-medium [overflow-wrap:anywhere]">{row.companyName}</span>
                <span className="text-muted-foreground">{why}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {plan.lock.length > 0 && <p className="text-muted-foreground">{OVERVIEW_COPY.reopening}</p>}
      {plan.open > 0 && (
        <ReasonField
          id={`${id}-reason`}
          open={plan.open}
          value={field.reason}
          error={field.fieldError}
          inputRef={field.reasonRef}
          onChange={field.onReason}
          hint={reasonForText(withOpen)}
        />
      )}
    </form>
  )
}
