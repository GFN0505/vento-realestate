import { useNavigate } from '@tanstack/react-router'
import type { ResolveUnmatchedOutput, UnmatchedItem } from '@vento/shared'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon, RefreshCwIcon } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { SubscriptionPicker } from '@/features/finance/record/subscription-picker'
import { CloseForeign } from './close-foreign'
import { LeaveForLater } from './leave-for-later'
import { bar, focusTitle, type MatchLayout, useFocusAfter } from './match-layout'
import { MatchAllocation, PickedSale, rememberPick, usePickedSale } from './match-preview'
import { MatchScopeContext, useCompanySales } from './match-source'
import { issuedText, MATCH_COPY, matchButton, paystackSaidText } from './match-words'
import { useOpener } from './note-form'
import { useMatch } from './use-match'
import type { UnmatchedAddress } from './use-unmatched-address'

export type MatchAreaProps = {
  item: UnmatchedItem
  /** The sale picked (the address's `sale`). */
  sale: string | undefined
  /** The sale picked (or none, Change) for this payment; the next payment once it's done. */
  address: {
    sale: (sale: string | undefined) => void
    next: UnmatchedAddress['next']
    /** Not buyer money (slice 14): with `finance.bank_import`'s journal path and Accounting. */
    notBuyer?: () => void
  }
  /** The open payment after this one, which takes its place once matched or closed. */
  nextId: string | undefined
  /** Beside the list (wide screens) or in a sheet, where the actions stick to the bottom. */
  layout: MatchLayout
  /** What Paystack said: after the match on a sheet, after the actions beside the list. */
  children: ReactNode
}

/**
 * The match panel (boards UnmatchedReceipts and UnmatchedMobile; plan §7, without "N possible",
 * Not buyer money or Split across buyers): **Find buyer** pre-filled with the named buyer or the
 * payer, then the allocation on the picked sale, then **Match and issue receipt**; **Leave for
 * later** keeps it in the queue with a note. Foreign money is closed as refunded in Paystack.
 */
export function MatchArea(props: MatchAreaProps) {
  const { item, layout, children } = props
  const navigate = useNavigate()
  const moveOn = () => {
    props.address.next(props.nextId)
    focusTitle(layout)
  }
  if (item.currency !== 'NGN') {
    return (
      <CloseForeign item={item} onClosed={moveOn} barClassName={bar(layout)}>
        {children}
      </CloseForeign>
    )
  }
  return (
    <NairaMatch
      {...props}
      onIssued={(out, buyer) => {
        toast.success(issuedText(out.receipt.number, buyer, out.emailTo), {
          action: {
            label: MATCH_COPY.openReceipt,
            onClick: () =>
              void navigate({
                to: '/finance/receipts/{-$receiptId}',
                params: { receiptId: out.receipt.id },
              }),
          },
        })
        moveOn()
      }}
    />
  )
}

/** What was typed in Find buyer per payment this visit, so Change starts from it again. */
const typed = new Map<string, string>()

function NairaMatch({
  item,
  sale,
  address,
  layout,
  children,
  onIssued,
}: MatchAreaProps & { onIssued: (out: ResolveUnmatchedOutput, buyer: string | null) => void }) {
  const [leaving, setLeaving] = useState(false)
  const leave = useOpener()
  const focus = useFocusAfter()
  const picked = usePickedSale(sale)
  const buyer = sale ? (picked.sale?.title ?? null) : null
  const match = useMatch(item, sale, (out) => onIssued(out, buyer))
  // The sale it couldn't go to is left out; a named buyer's other sales are what's wanted.
  const exclude = item.reason === 'sale_closed' ? (item.sale?.id ?? null) : null
  const change = () => {
    match.reset()
    focus.next('search')
    address.sale(undefined)
  }
  const ready = match.preview.data !== undefined && !match.preview.isFetching
  return (
    <>
      <section
        ref={focus.area}
        aria-labelledby={`match-${item.id}`}
        className="flex flex-col gap-3"
      >
        <h3 id={`match-${item.id}`} className="font-heading font-semibold text-sm">
          {MATCH_COPY.title}
        </h3>
        {sale ? (
          <>
            <PickedSale ref={focus.picked} picked={picked} onChange={change} />
            {match.changed && (
              <Alert variant="warning" aria-live="polite">
                <RefreshCwIcon aria-hidden />
                <AlertDescription>{match.changed}</AlertDescription>
              </Alert>
            )}
            <MatchAllocation
              match={match}
              amount={item.amount}
              buyer={buyer}
              reason={item.reason}
              onChange={change}
            />
          </>
        ) : (
          <MatchScopeContext.Provider value={{ companyId: item.company.id, exclude }}>
            <SubscriptionPicker
              key={item.id}
              label={MATCH_COPY.findBuyer}
              initial={typed.get(item.id) ?? item.buyer?.name ?? item.payer ?? ''}
              hint={paystackSaidText(item.payer, item.narration) ?? undefined}
              useFound={useCompanySales}
              noMatch={MATCH_COPY.noMatch}
              autoFocus={layout === 'sheet'}
              onText={(text) => void typed.set(item.id, text)}
              onPick={(id, pick) => {
                rememberPick(pick)
                match.reset()
                focus.next('picked')
                address.sale(id)
              }}
            />
          </MatchScopeContext.Provider>
        )}
      </section>
      {layout === 'sheet' && children}
      <div className={bar(layout)}>
        {leaving ? (
          <LeaveForLater
            item={item}
            onDone={() => setLeaving(false)}
            onCancel={() => {
              setLeaving(false)
              leave.back()
            }}
          />
        ) : (
          <>
            <SaveErrorAlert error={match.error} />
            {/* Primary first for screen readers and phones; beside the list it sits on the right. */}
            <div className="flex flex-col gap-2 md:flex-row-reverse md:flex-wrap md:justify-start">
              <Button
                type="button"
                onClick={() => void match.submit()}
                disabled={!sale || !ready || match.pending}
                aria-busy={match.pending || undefined}
                className="tabular-nums max-md:h-12"
              >
                {match.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
                {matchButton(item.amount)}
              </Button>
              <Button
                ref={leave.ref}
                type="button"
                variant="outline"
                onClick={() => setLeaving(true)}
                disabled={match.pending}
                className="max-md:h-12"
              >
                {MATCH_COPY.leave}
              </Button>
              {address.notBuyer && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={address.notBuyer}
                  disabled={match.pending}
                  className="max-md:h-12"
                >
                  {MATCH_COPY.notBuyer}
                </Button>
              )}
            </div>
            {!sale && (
              <p className="text-muted-foreground text-xs md:text-right">{MATCH_COPY.pickSale}</p>
            )}
          </>
        )}
      </div>
      {layout === 'panel' && children}
    </>
  )
}
