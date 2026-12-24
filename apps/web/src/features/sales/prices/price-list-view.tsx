import { Link } from '@tanstack/react-router'
import { APPROVAL_COPY, type PriceListDetail } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { useOnline } from '@vento/ui/lib/connection'
import { formatDate } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { Clock3Icon, LoaderCircleIcon, LockIcon } from 'lucide-react'
import { useCancelRequest } from '@/features/approvals/use-cancel-request'
import { naira } from '@/features/projects/costs/money-words'
import { PRICE_LIST_APPROVE } from '../units/units-queries'
import { chargeLine, draftLine, PHASE_TONE, PRICE_LISTS_COPY, phaseLabel } from './price-words'

/** A draft's last request: "Rejected by Aisha Bello: Hold until the roof slab is done." */
export function DecisionNote({
  list,
}: {
  list: Pick<PriceListDetail, 'waiting' | 'lastDecision'>
}) {
  const line = list.waiting ? null : draftLine(list)
  if (!line) return null
  return (
    <p
      role="status"
      className={
        line.tone === 'rose'
          ? 'rounded-[10px] border border-status-rose-border bg-status-rose-bg px-3.5 py-3 text-[13px] text-status-rose-fg'
          : 'text-[13px] text-muted-foreground'
      }
    >
      {line.text}
    </p>
  )
}

/** While a request waits: who decides, **See the request**, and the maker's **Cancel request**. */
function Waiting({ waiting }: { waiting: NonNullable<PriceListDetail['waiting']> }) {
  const online = useOnline()
  const cancel = useCancelRequest(undefined, PRICE_LIST_APPROVE)
  return (
    <section
      aria-label="Approval"
      className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-[12px] border border-status-amber-border bg-status-amber-bg px-3.5 py-3"
    >
      <p
        role="status"
        className="flex min-w-0 flex-1 basis-60 items-start gap-2.5 text-[13px] leading-snug"
      >
        <Clock3Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-amber-fg" />
        <span>
          <span className="font-semibold text-status-amber-fg">
            Waiting for approval by {waiting.waitingFor}
          </span>
          <br />
          <span className="text-muted-foreground text-xs">
            Nothing changes until it's approved.
          </span>
        </span>
      </p>
      <div className="flex shrink-0 items-center gap-2">
        <Link
          to="/approvals"
          search={{ tab: waiting.isOwn ? 'mine' : undefined, id: waiting.requestId }}
          className="rounded-sm px-1 font-semibold text-link text-xs underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-3"
        >
          See the request
        </Link>
        {waiting.isOwn && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => cancel.mutate(waiting.requestId)}
            disabled={cancel.isPending || !online}
            title={online ? undefined : APPROVAL_COPY.offline}
            className="max-md:h-11"
          >
            {cancel.isPending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            Cancel request
          </Button>
        )}
      </div>
    </section>
  )
}

/**
 * A list that can't be edited here: approved (it never changes; **Schedule next phase** instead),
 * waiting for approval, or a draft this person can only read.
 */
export function PriceListView({
  list,
  onNextPhase,
}: {
  list: PriceListDetail
  onNextPhase: (() => void) | null
}) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
        {list.phase ? (
          <StatusBadge tone={PHASE_TONE[list.phase]}>{phaseLabel(list.phase)}</StatusBadge>
        ) : list.waiting ? (
          <StatusBadge tone="amber">Waiting for approval</StatusBadge>
        ) : (
          <StatusBadge tone="slate">Draft</StatusBadge>
        )}
        <span>From {formatDate(list.effectiveFrom)}</span>
      </div>
      {list.waiting && <Waiting waiting={list.waiting} />}
      <DecisionNote list={list} />
      {list.status === 'approved' && (
        <div className="flex flex-col gap-2 rounded-[10px] border bg-muted/40 px-3.5 py-3 text-[13px]">
          <p className="flex items-start gap-2">
            <LockIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            {PRICE_LISTS_COPY.locked}
          </p>
          {list.approvedBy.length > 0 && (
            <p className="text-muted-foreground text-xs">
              Approved by {list.approvedBy.map((a) => a.name).join(', then ')}
              {list.approvedAt ? ` on ${formatDate(list.approvedAt)}` : ''}
            </p>
          )}
          {onNextPhase && (
            <Button variant="outline" onClick={onNextPhase} className="self-start max-md:h-11">
              {PRICE_LISTS_COPY.nextPhase}
            </Button>
          )}
        </div>
      )}
      <dl className="flex flex-col text-sm">
        {list.prices.map((p) => (
          <div
            key={p.type.id}
            className="flex items-baseline justify-between gap-3 border-t py-2.5 first:border-t-0"
          >
            <dt className="min-w-0">
              {p.type.name}
              <span className="block text-muted-foreground text-xs">
                {p.type.unitCount} {p.type.unitCount === 1 ? 'unit' : 'units'}
                {p.changePercent && p.changePercent !== 'new' && ` · ${p.changePercent}`}
              </span>
            </dt>
            <dd className={p.price ? 'tabular-nums' : 'text-muted-foreground'}>
              {p.price ? naira(p.price) : 'No price'}
            </dd>
          </div>
        ))}
        {list.unitPrices.map((u) => (
          <div
            key={u.unit.id}
            className="flex items-baseline justify-between gap-3 border-t py-2.5"
          >
            <dt className="text-muted-foreground">Unit {u.unit.number} · its own price</dt>
            <dd className="tabular-nums">{naira(u.price)}</dd>
          </div>
        ))}
      </dl>
      {list.missingTypes.map((m) => (
        <p key={m.id} className="text-status-amber-fg text-xs">
          {m.message}
        </p>
      ))}
      {list.charges.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="font-semibold text-sm">Charges</span>
          {list.charges.map((c) => (
            <span key={c.position} className="text-[13px] text-muted-foreground">
              {chargeLine(c)}
            </span>
          ))}
        </div>
      )}
      {list.note && (
        <p className="whitespace-pre-line text-[13px] text-muted-foreground">{list.note}</p>
      )}
    </>
  )
}
