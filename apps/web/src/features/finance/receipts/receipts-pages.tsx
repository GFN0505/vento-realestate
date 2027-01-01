import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { LazyPaidTwiceSheet } from '../paid-twice/paid-twice-lazy'
import { LazyRecordReceipt } from '../record/record-receipt-lazy'
import { ReceiptPage } from './receipt-page'
import { ReceiptsPage } from './receipts-page'
import { receiptsRoute } from './receipts-route'
import { validateReceiptsSearch } from './receipts-search'
import { useReceiptsAddress } from './use-receipts-address'

type Shell = { entity?: string }

/**
 * `/finance/receipts` is the list, `/finance/receipts/<id>` a receipt: one route, one chunk.
 * Record receipt opens over either from the address (⌘K, the list's button).
 */
export function ReceiptsPages() {
  const { receiptId } = receiptsRoute.useParams()
  const raw = receiptsRoute.useSearch() as Record<string, unknown> & Shell
  const search = { ...validateReceiptsSearch(raw), entity: raw.entity }
  const address = useReceiptsAddress()
  const canRecord = can(useEffectiveAccess().permissions, 'finance', 'create')
  return (
    <>
      {receiptId ? (
        <ReceiptPage key={receiptId} id={receiptId} sheet={search.sheet} />
      ) : (
        <ReceiptsPage search={search} />
      )}
      <LazyRecordReceipt
        open={canRecord && search.sheet === 'record-receipt'}
        subscriptionId={search.sub}
        onPick={address.pickSubscription}
        onClose={address.closeSheet}
      />
      <LazyPaidTwiceSheet
        open={!receiptId && search.sheet === 'paid-twice'}
        entity={search.entity}
        onClose={address.closeSheet}
      />
    </>
  )
}
