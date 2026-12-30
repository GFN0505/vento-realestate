import { Link } from '@tanstack/react-router'
import type { VirtualAccountRow } from '@vento/shared'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon } from 'lucide-react'
import { fixOf } from './accounts-words'
import { CopyButton } from './copy-button'
import { INTEGRATIONS_COPY } from './integrations-words'
import type { PaystackActions } from './use-paystack-actions'

type Props = {
  row: VirtualAccountRow
  /** Finance edit: Try again. */
  canRetry: boolean
  /** Sales edit: the fix opens the contact's edit sheet; otherwise who to ask. */
  canEditContacts: boolean
  actions: PaystackActions
  entityId: string
}

const fixLink =
  'inline-flex min-h-11 items-center font-semibold text-[13px] text-link underline-offset-4 hover:underline md:min-h-0'

/**
 * One buyer: their name (to the contact), and why they have no account yet with its fix and
 * **Try again**, or the account they have with **Copy**. Stacks on phones.
 */
export function AccountRow({ row, canRetry, canEditContacts, actions, entityId }: Props) {
  const fix = row.reason ? fixOf(row.reason.code) : null
  const retrying = actions.pending?.kind === 'retry' && actions.pending.key === row.id
  return (
    <li
      aria-label={row.contact.name}
      className="flex flex-col gap-1.5 py-3 text-[13px] sm:flex-row sm:items-center sm:gap-3"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Link
          to="/contacts/{-$contactId}"
          params={{ contactId: row.contact.id }}
          className="w-fit font-semibold underline-offset-4 hover:underline"
        >
          {row.contact.name}
        </Link>
        {row.reason && <span className="text-muted-foreground">{row.reason.words}</span>}
        {row.status === 'pending' && <span className="text-muted-foreground">Being set up</span>}
        {row.account && (
          <span className="text-muted-foreground tabular-nums">
            {row.account.bankName} · {row.account.accountNumber} · {row.account.accountName}
          </span>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {fix?.kind === 'contact' && !canEditContacts && (
          <span className="text-muted-foreground">{fix.ask}</span>
        )}
        {fix?.kind === 'contact' && canEditContacts && (
          <Link
            aria-label={`${fix.label} for ${row.contact.name}`}
            to="/contacts/{-$contactId}"
            params={{ contactId: row.contact.id }}
            search={{ sheet: 'edit' }}
            className={fixLink}
          >
            {fix.label}
          </Link>
        )}
        {/* After a contact fix too: the server says if the detail is still missing. */}
        {fix && canRetry && (
          <Button
            type="button"
            aria-label={`Try again for ${row.contact.name}`}
            variant="outline"
            size="sm"
            disabled={actions.pending !== null}
            onClick={() => void actions.retry(entityId, [row.id])}
            className="max-md:h-11"
          >
            {retrying && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            {INTEGRATIONS_COPY.tryAgain}
          </Button>
        )}
        {row.account && (
          <CopyButton
            text={row.account.accountNumber}
            done={INTEGRATIONS_COPY.accountCopied}
            label={`Copy ${row.contact.name}'s account number`}
            className="max-md:h-11"
          />
        )}
      </div>
    </li>
  )
}
