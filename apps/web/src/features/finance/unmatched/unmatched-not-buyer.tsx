import { useQuery, useQueryClient } from '@tanstack/react-query'
import { clearsLabel, currency, type UnmatchedItem } from '@vento/shared'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import type { ClearsTarget } from '@/features/finance/accounting/journals/manual/journal-values'
import { ClearingJournal } from '@/features/finance/statements/clearing-journal'
import { NOT_BUYER_COPY, NotBuyerMoney } from '@/features/finance/statements/not-buyer-money'
import { refreshStatements } from '@/features/finance/statements/statement-queries'
import { unmatchedItemQuery } from './unmatched-queries'
import type { UnmatchedSearch } from './unmatched-search'
import { itemTitle } from './unmatched-words'
import type { UnmatchedAddress } from './use-unmatched-address'

/**
 * A Paystack payment's clearing journal: Dr Paystack suspense, the line fixed. Null for a
 * currency Vento doesn't keep books in (Paystack can send any).
 */
export function paystackClears(item: UnmatchedItem): ClearsTarget | null {
  const kept = currency.safeParse(item.currency)
  if (!kept.success) return null
  return {
    input: { kind: 'unmatched', id: item.id },
    label: clearsLabel('unmatched', {
      amount: item.amount,
      currency: kept.data,
      on: item.receivedOn,
    }),
    side: 'debit',
    amount: item.amount,
    currency: kept.data,
    account: 'Paystack suspense',
    ngn: kept.data === 'NGN' ? item.amount : null,
  }
}

/**
 * Not buyer money on a Paystack payment (plan §7, decision 0095): a journal only (a vendor's
 * refund, a staff payment, a mistake), with the suspense line fixed, over the queue.
 */
export function UnmatchedNotBuyer({
  search,
  canItem,
  address,
}: {
  search: UnmatchedSearch
  canItem: boolean
  address: UnmatchedAddress
}) {
  const queryClient = useQueryClient()
  const id = search.item
  const item = useQuery({ ...unmatchedItemQuery(id ?? ''), enabled: id !== undefined }).data
  return (
    <>
      <Sheet
        open={id !== undefined && search.sheet === 'not-buyer-money' && item !== undefined}
        onOpenChange={(o) => !o && address.closeSheet()}
      >
        <SheetFrame
          title={NOT_BUYER_COPY.title}
          description={item ? itemTitle(item) : undefined}
          // Opened from the payment's panel: focus goes back to its row.
          onCloseAutoFocus={(event) => {
            const row = document.querySelector<HTMLElement>(`[data-unmatched-id="${id}"]`)
            if (!row) return
            event.preventDefault()
            row.focus()
          }}
        >
          <NotBuyerMoney
            account="Paystack"
            canItem={canItem}
            onJournal={() => address.journal('new')}
            onDone={address.closeSheet}
          />
        </SheetFrame>
      </Sheet>
      {item && (
        <ClearingJournal
          journal={search.journal}
          entityId={item.company.id}
          clears={paystackClears(item) ?? undefined}
          onCreated={(d) => address.journal(d.id)}
          onClose={() => {
            address.closeSheet()
            void refreshStatements(queryClient)
          }}
        />
      )}
    </>
  )
}
