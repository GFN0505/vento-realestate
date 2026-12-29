import { Fragment } from 'react'
import { accountParts } from './revaluation-words'

/** An account's name that wraps between its parts, never inside "Bank ··7890" or "· Refunds payable". */
export function AccountName({ label }: { label: string }) {
  return accountParts(label).map((part, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed label, in order.
    <Fragment key={i}>
      {i > 0 && ' '}
      {i > 0 ? <span className="whitespace-nowrap">{part}</span> : part}
    </Fragment>
  ))
}
