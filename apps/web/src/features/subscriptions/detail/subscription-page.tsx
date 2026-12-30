import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { SubscriptionDetail } from '@vento/shared'
import { ArrowLeftIcon } from 'lucide-react'
import { useRef } from 'react'
import { useFeature } from '@/features/availability/use-available-features'
import { RecordButton } from '@/features/finance/record/record-button'
import { LazyRecordReceipt } from '@/features/finance/record/record-receipt-lazy'
import { LazyRecordRefund } from '@/features/finance/refunds/record-refund-lazy'
import { RefundCard } from '@/features/finance/refunds/refund-card'
import { refundFrom } from '@/features/finance/refunds/refund-from'
import { refundQuery } from '@/features/finance/refunds/refund-queries'
import { PaymentsCard } from '@/features/finance/subscription/payments-card'
import { LazyRequerySheet } from '@/features/finance/subscription/requery-lazy'
import { PlanCard } from '@/features/payments/plan-card/plan-card'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { LazyLetterTermsSheet } from '@/features/sales/letter-terms/letter-terms-lazy'
import { usePageTitle } from '@/features/shell/use-page-title'
import { can } from '@/lib/permissions'
import { subscriptionQuery } from '../subscriptions-queries'
import type { SubscriptionsSearch } from '../subscriptions-search'
import { useSubscriptionsAddress } from '../use-subscriptions-address'
import { LazyAllocateDialog, LazyReissueDialog } from './allocate-dialog-lazy'
import { ChaseCard, SaleStatement, useChase } from './chase-parts'
import { ChaseStrip } from './chase-strip'
import { ChecklistCard } from './checklist-card'
import { DetailSkeleton } from './detail-skeleton'
import { DocumentsCard } from './documents-card'
import { EarlierSchedules } from './earlier-schedules'
import { LazyEndSheet } from './end-lazy'
import { endMenuFor, endSheetOpen, useStaleEndSheet } from './end-menu'
import { EndingBanner } from './ending-banner'
import { kindOfSheet } from './ending-words'
import { ExtendOfferSheet } from './extend-offer-sheet'
import { SubscriptionLoadError } from './load-error'
import { planLine } from './plan-line'
import { PriceCard } from './price-card'
import { LazyRescheduleSheet } from './reschedule/reschedule-lazy'
import { RescheduleBanner } from './reschedule-banner'
import { SubscriptionActivity } from './subscription-activity'
import { SubscriptionHeader } from './subscription-header'
import { LazyUploadContractSheet } from './upload-contract-lazy'
import { useAllocateAddress } from './use-allocate-address'
import { useHeldOpen } from './use-held-open'
import { useLetterActions } from './use-letter-actions'

const TAKES_RECEIPTS = new Set(['offered', 'active', 'completed'])

/**
 * A subscription (board SubscriptionDetail, detail archetype): the header, what it waits for,
 * the payment plan and its payments, and beside them the price and the documents. **Record receipt**
 * (Finance create) opens over it from the address (`?sheet=record-receipt`). Extend offer is in the address
 * (`?sheet=extend`), so Back closes it, as are Issue allocation letter's confirm (`?allocate=1`, Home's
 * link) and Reissue letter (`?sheet=reissue-allocation`), and Upload signed contract (`?sheet=upload-contract`). An ended
 * sale with money received shows its *Refund* card, with Record refund payment at `?sheet=record-refund`;
 * ⋯ Cancel subscription and Mark as defaulted open at `?sheet=cancel|default` (slice 7), and
 * Reschedule plan at `?sheet=reschedule` (slice 8, `&again=` for **Ask again**), and Check for a
 * missed transfer at `?sheet=requery` (Finance slice 12).
 */
/** An imported sale's schedule is Vento Real Estate's own, from the sale date (design review). */
const IMPORTED_PLAN_NOTE =
  'Imported. Instalments follow Vento Real Estate’s schedule from the sale date.'

type Overlays = Pick<SubscriptionsSearch, 'sheet' | 'allocate' | 'again'>

const RESCHEDULE_SHEET = ['reschedule']

export function SubscriptionPage({ id, sheet, allocate, again }: { id: string } & Overlays) {
  const query = useQuery(subscriptionQuery(id))
  const s = query.data
  usePageTitle(s ? `${s.number} · ${s.buyer.name}` : 'Subscription', {
    module: 'sales',
    recent: s !== undefined,
  })
  return (
    <div className="flex flex-col gap-5 pb-6">
      <Link
        to="/sales/subscriptions/{-$subscriptionId}"
        params={{ subscriptionId: undefined }}
        preload="intent"
        className="inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        Subscriptions
      </Link>
      {query.isError && !s ? (
        <SubscriptionLoadError
          error={query.error}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      ) : !s ? (
        <DetailSkeleton />
      ) : (
        <Loaded s={s} sheet={sheet} allocate={allocate} again={again} />
      )}
    </div>
  )
}

function Loaded({ s, sheet, allocate, again }: { s: SubscriptionDetail } & Overlays) {
  const address = useSubscriptionsAddress()
  const letters = useLetterActions(s.id, `Letter of offer · ${s.unit.number} · ${s.buyer.name}`)
  const allocationLetters = useLetterActions(
    s.id,
    `Allocation letter · ${s.unit.number} · ${s.buyer.name}`,
    'allocation_letter',
  )
  const current = s.letters.find((l) => l.status === 'issued')
  const canExtend = s.status === 'offered' && s.can.extendOffer
  // Money lands on offered, active and completed sales (spec *Receipt*); Finance create records it.
  const money = useFeature('finance')
  const access = useEffectiveAccess()
  const perms = access.permissions
  const allocates = can(perms, 'sales', 'edit')
  const editsTerms = can(perms, 'documents', 'edit')
  const shareAllocation = (version: number) => void allocationLetters.share(version)
  const chase = useChase(s)
  const confirm = useAllocateAddress(s, allocate)
  const reissueOpen = useHeldOpen(sheet === 'reissue-allocation', s.can.reissueAllocation)
  const uploadOpen = useHeldOpen(sheet === 'upload-contract', s.can.uploadContract)
  const canRecord = money && can(perms, 'finance', 'create') && TAKES_RECEIPTS.has(s.status)
  // Slice 12: Check for a missed transfer, for a naira sale with Paystack (Finance create).
  const canRequery = canRecord && s.currency === 'NGN' && access.features.has('finance.paystack')
  // Slice 7: an ended sale with money received has a refund (payments' `finance`).
  const hasRefund = money && s.money.refund !== null
  const refund = useQuery({ ...refundQuery(s.id), enabled: hasRefund }).data ?? null
  const canRecordRefund = refund?.can.recordPayment === true && refund.status !== 'paid'
  // A refund still to pay is the work on an ended sale: it leads the page (above the plan's void
  // rows on a phone). Once paid it sits after the plan.
  const refundFirst = hasRefund && refund !== null && refund.status !== 'paid'
  const refundCard = hasRefund && (
    <div className={refundFirst ? 'min-w-0 max-lg:order-0' : 'min-w-0 max-lg:order-2'}>
      <RefundCard subscriptionId={s.id} onRecord={address.openRecordRefund} />
    </div>
  )
  // Only a letter that can go to the buyer: never one with the placeholder terms.
  const share = current && s.can.shareLetter && !current.placeholderTerms
  const onShare = share ? () => void letters.share(current.version) : null
  // Slice 7: Cancel subscription / Mark as defaulted at `?sheet=cancel|default`.
  const ending = endSheetOpen(s, sheet)
  useStaleEndSheet(sheet, ending !== null, address.dropSheet)
  const lastEnd = useRef(ending ?? 'cancel')
  if (ending) lastEnd.current = ending
  // Slice 8: Reschedule plan, held open once open (sending it turns `can.reschedule` off).
  const rescheduling = useHeldOpen(sheet === 'reschedule', s.can.reschedule)
  useStaleEndSheet(sheet, rescheduling, address.dropSheet, RESCHEDULE_SHEET)
  return (
    <>
      <SubscriptionHeader
        s={s}
        onExtend={canExtend ? address.openExtend : null}
        onShare={onShare}
        sharing={letters.busy !== null}
        onAllocate={allocates ? address.openAllocate : null}
        end={endMenuFor(s, address.openEnd)}
      />
      <EndingBanner s={s} />
      <RescheduleBanner s={s} />
      <ChaseStrip
        s={s}
        chase={chase}
        onLogCall={address.openLogCall}
        onRemind={address.openRemind}
      />
      {/*
       * Phones stack one column with Documents above Payments (UI review): the columns dissolve
       * into the grid below lg and each card takes its place by order.
       */}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
        <div className="flex min-w-0 flex-col gap-4 max-lg:contents">
          {refundFirst && refundCard}
          {(s.status === 'offered' || s.warnings.length > 0) && (
            <div className="max-lg:order-1">
              <ChecklistCard s={s} />
            </div>
          )}
          <div className="min-w-0 max-lg:order-2">
            <PlanCard
              money={s.money}
              schedule={s.schedule}
              planLine={planLine(s)}
              rate={s.lines.fx?.rate ?? null}
              note={s.importedOn ? IMPORTED_PLAN_NOTE : undefined}
              endedOn={s.ending?.endedOn ?? null}
              rescheduledOn={s.rescheduled?.lastOn ?? null}
              footer={<EarlierSchedules s={s} />}
              action={
                (canRecord || chase.statement) && (
                  <div className="flex gap-2 max-md:w-full">
                    <SaleStatement s={s} chase={chase} />
                    {canRecord && (
                      <RecordButton onClick={address.openRecordReceipt} className="max-md:flex-1" />
                    )}
                  </div>
                )
              }
            />
          </div>
          {!refundFirst && refundCard}
          {money && (
            <div className="min-w-0 max-lg:order-4">
              <PaymentsCard s={s} onRequery={canRequery ? address.openRequery : null} />
            </div>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4 max-lg:contents">
          <div className="min-w-0 max-lg:order-5">
            <PriceCard s={s} />
          </div>
          <div className="min-w-0 max-lg:order-3">
            <DocumentsCard
              s={s}
              offerActions={letters}
              allocationActions={allocationLetters}
              onSetTerms={address.openLetterTerms}
              onSetTermsForAllocation={editsTerms ? address.openLetterTerms : null}
              onReissue={address.openReissue}
              onAllocate={allocates ? address.openAllocate : null}
              onUploadContract={allocates ? address.openUploadContract : null}
            />
          </div>
          <div className="min-w-0 max-lg:order-5">
            <ChaseCard s={s} chase={chase} sheet={sheet} />
          </div>
          <div className="min-w-0 max-lg:order-5">
            <SubscriptionActivity s={s} />
          </div>
        </div>
      </div>
      <LazyEndSheet
        open={ending !== null}
        s={s}
        kind={kindOfSheet(ending ?? lastEnd.current)}
        onClose={address.closeSheet}
      />
      <LazyRescheduleSheet
        open={rescheduling}
        s={s}
        again={again}
        onClose={address.closeSheet}
        onAgainGone={address.dropAgain}
      />
      <LazyRequerySheet
        key={s.id}
        open={canRequery && sheet === 'requery'}
        s={s}
        onClose={address.closeSheet}
      />
      <ExtendOfferSheet open={canExtend && sheet === 'extend'} s={s} onClose={address.closeSheet} />
      <LazyRecordReceipt
        open={canRecord && sheet === 'record-receipt'}
        subscriptionId={s.id}
        onClose={address.closeSheet}
      />
      {refund && (
        <LazyRecordRefund
          open={canRecordRefund && sheet === 'record-refund'}
          refund={refund}
          sale={{
            subscriptionId: s.id,
            line: `${s.buyer.name} · ${s.number} · ${s.project.name} ${s.unit.number}`,
            entityId: s.entityId,
            entityName: s.entityName,
            number: s.number,
            endedOn: s.ending ? refundFrom(s.ending.endedOn, s.ending.endedAt) : null,
          }}
          onClose={address.closeSheet}
        />
      )}
      <LazyAllocateDialog
        open={confirm}
        s={s}
        onClose={address.closeAllocate}
        onShare={shareAllocation}
      />
      <LazyReissueDialog
        open={reissueOpen}
        s={s}
        onClose={address.closeSheet}
        onShare={shareAllocation}
      />
      <LazyUploadContractSheet open={uploadOpen} s={s} onClose={address.closeSheet} />
      <LazyLetterTermsSheet
        open={sheet === 'letter-terms'}
        project={s.project}
        onClose={address.closeSheet}
      />
    </>
  )
}
