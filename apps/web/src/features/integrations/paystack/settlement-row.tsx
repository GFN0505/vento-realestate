import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  dueDateText,
  paidText,
  type SettlementRow as Row,
  SETTLEMENT_CHECK_LABELS,
  SETTLEMENT_EXPLAINED_MESSAGE,
  shortReference,
} from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { NoteForm, refreshOnConflict, useOpener } from '@/features/finance/unmatched/note-form'
import { client } from '@/lib/orpc'
import { invalidatePaystack } from './paystack-queries'
import { checkTone, explainable, paymentsText, SETTLEMENTS_COPY } from './settlements-words'

type Props = {
  row: Row
  entityId: string
  /** Finance create: Mark explained. */
  canExplain: boolean
  /** Accounting view: its journal entry. */
  canOpenJournal: boolean
}

const linkClass =
  'inline-flex min-h-11 items-center rounded-sm font-semibold text-[13px] text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-0'

/**
 * One settlement: the day and what Paystack paid, the check's chip and words, how many payments
 * and the bank it reached, its journal entry, and **Mark explained** (a note, once) when it
 * doesn't add up. Stacks on phones.
 */
export function SettlementRow({ row, entityId, canExplain, canOpenJournal }: Props) {
  const queryClient = useQueryClient()
  const [explaining, setExplaining] = useState(false)
  const opener = useOpener()
  const self = useRef<HTMLLIElement>(null)
  const day = dueDateText(row.settledOn)
  return (
    <li
      ref={self}
      // Focus comes back here once it's marked explained (the button has gone).
      tabIndex={-1}
      aria-label={`Settlement on ${day}`}
      className="flex flex-col gap-2 rounded-sm py-3 text-[13px] outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="font-semibold tabular-nums">
          {day} · {paidText(row.paid, row.currency)}
        </span>
        {/* Explained: nothing more to do, so it reads as done (slate), not as a problem. */}
        <StatusBadge tone={row.explained ? 'slate' : checkTone(row.check)}>
          {row.explained ? SETTLEMENTS_COPY.explained : SETTLEMENT_CHECK_LABELS[row.check]}
        </StatusBadge>
      </div>
      <p className="text-muted-foreground tabular-nums">
        {paymentsText(row.payments)} · {row.bankAccount.label} · {row.checkWords}
      </p>
      {row.unknownReferences.length > 0 && (
        <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
          {SETTLEMENTS_COPY.unknownRefs}:{' '}
          <span className="font-mono">{row.unknownReferences.map(shortReference).join(', ')}</span>
        </p>
      )}
      {row.explained && (
        <p className="rounded-md border bg-muted/40 px-3 py-2">
          <span className="font-medium">
            Explained by {row.explained.by} · {formatDate(row.explained.at)}
          </span>
          <span className="block text-muted-foreground [overflow-wrap:anywhere]">
            {row.explained.note}
          </span>
        </p>
      )}
      {explaining ? (
        <NoteForm
          draftKey={`settlement:${row.id}`}
          submitLabel={SETTLEMENTS_COPY.saveExplained}
          onCancel={() => {
            setExplaining(false)
            opener.back()
          }}
          onSubmit={async (note) => {
            const refresh = async () => invalidatePaystack(queryClient)
            await refreshOnConflict(
              () => client.paystack.explainSettlement({ id: row.id, note }),
              refresh,
            )
            toast.success(SETTLEMENT_EXPLAINED_MESSAGE)
            setExplaining(false)
            void refresh()
            requestAnimationFrame(() => self.current?.focus())
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {row.entry && canOpenJournal ? (
            <Link
              to="/finance/accounting/journals/{-$entryId}"
              params={{ entryId: row.entry.id }}
              search={{ entity: entityId }}
              preload="intent"
              className={linkClass}
            >
              Open {row.entry.number}
            </Link>
          ) : (
            !row.entry && (
              <span className="text-muted-foreground text-xs">{SETTLEMENTS_COPY.notPosted}</span>
            )
          )}
          {canExplain && explainable(row) && (
            <Button
              ref={opener.ref}
              type="button"
              variant="outline"
              size="sm"
              aria-label={`${SETTLEMENTS_COPY.markExplained}: settlement on ${day}`}
              onClick={() => setExplaining(true)}
              className="ml-auto max-md:h-11"
            >
              {SETTLEMENTS_COPY.markExplained}
            </Button>
          )}
        </div>
      )}
    </li>
  )
}
