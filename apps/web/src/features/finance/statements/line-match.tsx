import type { MatchLineOutput, ReceiptFx, StatementLineRow } from '@vento/shared'
import { dueDateText, moneyText } from '@vento/shared'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { Checkbox } from '@vento/ui/ui/checkbox'
import { Label } from '@vento/ui/ui/label'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { LoaderCircleIcon, RefreshCwIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { AllocationPreview } from '@/features/finance/record/allocation-preview'
import { SubscriptionPicker } from '@/features/finance/record/subscription-picker'
import { bar } from '@/features/finance/unmatched/match-layout'
import { PickedSale, rememberPick, usePickedSale } from '@/features/finance/unmatched/match-preview'
import { MatchScopeContext, useCompanySales } from '@/features/finance/unmatched/match-source'
import { MATCH_COPY } from '@/features/finance/unmatched/match-words'
import { LineLinks } from './line-links'
import { LineRate } from './line-rate'
import { nameFromNarration } from './narration'
import { duplicateOf, type LineMatch, useLineMatch } from './use-line-match'

export type LineMatchProps = {
  line: StatementLineRow
  companyId: string
  /** The sale picked (the address's `sale`), or the proposal's. */
  sale: string | undefined
  onSale: (sale: string | undefined) => void
  onIssued: (out: MatchLineOutput, buyer: string | null) => void
  /** Linked to the possible duplicate the server named instead. */
  onLinked: () => void
}

/** What Find buyer starts from per line this visit, so Change starts from it again. */
const typed = new Map<string, string>()

/**
 * Find buyer on a statement line (plan §7 line sheet; the slice 13 match panel): the search
 * pre-filled from the narration's name, then the allocation on the picked sale, the receipt's
 * date and method, and **Match and issue receipt**. A foreign account asks for the rate.
 */
export function LineMatchArea({
  line,
  companyId,
  sale,
  onSale,
  onIssued,
  onLinked,
}: LineMatchProps) {
  const id = useId()
  const [fx, setFx] = useState<ReceiptFx | null>(null)
  const [email, setEmail] = useState(true)
  const picked = usePickedSale(sale)
  const buyer = sale ? (picked.sale?.title ?? null) : null
  const match = useLineMatch(line, sale, fx, (out) => onIssued(out, buyer))
  const ready = match.preview.data !== undefined && !match.preview.isFetching
  const dup = duplicateOf(match.error)
  const change = () => {
    match.reset()
    onSale(undefined)
  }
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <h3 id={`${id}-title`} className="font-heading font-semibold text-sm">
        {MATCH_COPY.title}
      </h3>
      {sale ? (
        <>
          <PickedSale picked={picked} onChange={change} />
          {line.currency !== 'NGN' && <LineRate line={line} subscriptionId={sale} onRate={setFx} />}
          {match.changed && (
            <Alert variant="warning" aria-live="polite">
              <RefreshCwIcon aria-hidden />
              <AlertDescription>{match.changed}</AlertDescription>
            </Alert>
          )}
          <Preview match={match} line={line} />
        </>
      ) : (
        <MatchScopeContext.Provider value={{ companyId, exclude: null, currency: line.currency }}>
          <SubscriptionPicker
            key={line.id}
            label={MATCH_COPY.findBuyer}
            initial={typed.get(line.id) ?? nameFromNarration(line.narration)}
            hint={`The bank says: “${line.narration}”`}
            useFound={useCompanySales}
            noMatch={(q) =>
              `No open sale in this company matches “${q}”. Try the buyer's name, phone, unit or SUB number.`
            }
            autoFocus={false}
            onText={(text) => void typed.set(line.id, text)}
            onPick={(pick, item) => {
              rememberPick(item)
              match.reset()
              onSale(pick)
            }}
          />
        </MatchScopeContext.Provider>
      )}
      <SaveErrorAlert error={match.error} />
      {dup && (
        <LineLinks
          line={line}
          extra={[
            {
              key: dup.id,
              target: { receiptId: dup.id },
              label: `Link to ${dup.number}`,
              detail: 'Same reference and amount',
            },
          ]}
          onDone={onLinked}
        />
      )}
      {sale && !dup && (
        // The sheet's bottom bar on phones (the X closes it), above the keyboard.
        <div className={bar('sheet')}>
          <div className="flex min-h-11 items-center gap-2 md:min-h-0">
            <Checkbox
              id={`${id}-email`}
              checked={email}
              onCheckedChange={(v) => setEmail(v === true)}
            />
            <Label htmlFor={`${id}-email`} className="font-normal text-sm">
              Email the receipt to the buyer
            </Label>
          </div>
          <Button
            type="button"
            onClick={() => void match.submit(email)}
            disabled={!ready || match.pending}
            aria-busy={match.pending || undefined}
            className="tabular-nums max-md:h-12"
          >
            {match.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            Match and issue receipt {moneyText(line.amount, line.currency)}
          </Button>
        </div>
      )}
    </section>
  )
}

function Preview({ match, line }: { match: LineMatch; line: StatementLineRow }) {
  const { preview } = match
  if (preview.isError && !preview.data) {
    return <SaveErrorAlert error={preview.error} />
  }
  if (!preview.data) {
    if (!preview.isFetching) return null
    return (
      <div aria-hidden className="flex flex-col gap-2">
        <Skeleton className="h-3 w-36" />
        <Skeleton className="h-14 w-full rounded-[10px]" />
      </div>
    )
  }
  const p = preview.data
  return (
    <div
      aria-busy={preview.isFetching || undefined}
      className="flex flex-col gap-3 transition-opacity duration-150 aria-busy:opacity-60"
    >
      <AllocationPreview
        allocation={{ lines: p.lines, credit: p.credit }}
        currency={line.currency}
        depositRowId={null}
      />
      <ul className="flex flex-col gap-1 text-[13px] text-muted-foreground">
        <li>Receipt dated {dueDateText(p.receivedOn)}</li>
        {p.movedWords && <li>{p.movedWords}</li>}
        {p.method === 'cash' && (
          <li className="text-status-amber-fg">
            Recorded as cash paid in at a branch: the AML cash limits apply.
          </li>
        )}
      </ul>
    </div>
  )
}
