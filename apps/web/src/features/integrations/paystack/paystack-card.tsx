import { PAYSTACK_PAUSED_WORDS, type PaystackCompanyCard } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { CirclePauseIcon, PlugIcon, TriangleAlertIcon } from 'lucide-react'
import { CHECKLIST_COPY } from '@/features/checklist/checklist-copy'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { CardMenu } from './card-menu'
import { Fact, WebhookAddress } from './card-parts'
import {
  cardState,
  disconnectedText,
  INTEGRATIONS_COPY,
  isLocalAddress,
  modeText,
  stateBadge,
  waitingText,
} from './integrations-words'
import { LiveFacts } from './live-facts'
import { PaymentsFact } from './payments-fact'
import type { SettlementsChip } from './paystack-search'
import { SettlementsFact } from './settlements-fact'
import type { PaystackActions } from './use-paystack-actions'
import { RequestActions, WaitingLine } from './waiting-line'

export type CardHandlers = {
  connect: (entityId: string) => void
  settlement: (entityId: string) => void
  disconnect: (entityId: string) => void
  showAccounts: (
    entityId: string,
    connection: NonNullable<PaystackCompanyCard['connection']>,
  ) => void
  preloadConnect: () => void
  preloadAccounts: () => void
  /** Finance slice 13: the settlements panel, on *Flagged* or *All*. */
  showSettlements: (entityId: string, chip: SettlementsChip) => void
  preloadSettlements: () => void
}

type Props = { card: PaystackCompanyCard; actions: PaystackActions; on: CardHandlers }

/**
 * One company's Paystack card (board SetIntegrations; plan §7): not connected, waiting for
 * approval, connected (with its flag, if Paystack stopped the run) or disconnected. Finance edit
 * acts; everyone else with Finance view reads it.
 */
export function PaystackCard({ card, actions, on }: Props) {
  const seeRequests = useEffectiveAccess().approvals === true
  const state = cardState(card)
  const badge = stateBadge(card)
  const c = card.connection
  const p = card.pending
  const id = card.entity.id
  const busy = (kind: string, key: string) =>
    actions.pending?.kind === kind && actions.pending.key === key
  return (
    <section
      aria-labelledby={`paystack-${id}`}
      className="flex min-w-0 flex-col gap-3 rounded-[10px] border bg-card p-4 sm:px-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            id={`paystack-${id}`}
            tabIndex={-1}
            className="font-heading font-semibold text-[15px] outline-hidden"
          >
            {INTEGRATIONS_COPY.paystack}
          </h2>
          <p className="font-medium text-[13px]">{card.entity.name}</p>
          <p className="text-muted-foreground text-xs">{INTEGRATIONS_COPY.paystackWhat}</p>
        </div>
        <span className="flex shrink-0 items-center gap-1">
          <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
          {state === 'live' && c && card.canConnect && (
            <CardMenu company={card.entity.name} entityId={id} on={on} />
          )}
        </span>
      </div>
      {/* The company's own pause always shows (it outlasts a reconnect); an everyone pause only
          on a connected card, so a company that never connected isn't told about Paystack it
          doesn't use (B6 review T6). */}
      {card.paused && (state === 'live' || card.paused.by === 'company') && (
        <PausedNotice paused={card.paused} />
      )}
      {state === 'live' && c?.flag && (
        <div
          role="status"
          className="flex flex-col items-start gap-2 rounded-md border border-status-rose-border bg-status-rose-bg px-3 py-2.5 text-[13px] text-status-rose-fg"
        >
          <span className="flex items-start gap-2">
            <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0">{c.flag.message}</span>
          </span>
          {card.canConnect && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy('retry', id)}
              onClick={() =>
                c.flag?.kind === 'key_rejected' ? on.connect(id) : void actions.retry(id)
              }
              className="max-md:h-11"
            >
              {c.flag.kind === 'key_rejected'
                ? INTEGRATIONS_COPY.changeKeys
                : INTEGRATIONS_COPY.tryAgain}
            </Button>
          )}
        </div>
      )}
      {state === 'live' && c && (
        <LiveFacts
          connection={c}
          onShowAccounts={() => on.showAccounts(id, c)}
          onPreloadAccounts={on.preloadAccounts}
          payments={
            <>
              <PaymentsFact payments={c.payments} entityId={id} actions={actions} />
              <SettlementsFact
                line={c.payments.settlements}
                entityId={id}
                actions={actions}
                onShow={(chip) => on.showSettlements(id, chip)}
                onPreload={on.preloadSettlements}
              />
            </>
          }
        />
      )}
      {state === 'live' && p?.request && (
        <WaitingLine
          what={`New keys ${modeText(p.mode, p.keyLast4)}`}
          request={p.request}
          canCancel={card.canConnect}
          seeRequests={seeRequests}
          actions={actions}
        />
      )}
      {state === 'live' && c?.settlementRequest && (
        <WaitingLine
          what={`New settlement account ${c.settlementRequest.settlesTo.label}`}
          request={c.settlementRequest}
          canCancel={card.canConnect}
          seeRequests={seeRequests}
          actions={actions}
        />
      )}
      {state === 'waiting' && p && (
        <>
          <p className="font-medium text-[13px]">{waitingText(p.request?.waitingFor ?? '')}</p>
          <dl>
            <Fact label="Mode">{modeText(p.mode, p.keyLast4)}</Fact>
            <Fact label="Settles to">{p.settlesTo.label}</Fact>
            <WebhookAddress
              url={p.webhookUrl}
              mode={p.mode}
              reachable={c?.webhookReachable ?? !isLocalAddress(p.webhookUrl)}
            />
          </dl>
        </>
      )}
      {state === 'disconnected' && c && (
        <p className="text-[13px] text-muted-foreground">
          {disconnectedText(c)}. {INTEGRATIONS_COPY.disconnectedKeep}
        </p>
      )}
      {state === 'none' && (
        <p className="text-[13px] text-muted-foreground">{CHECKLIST_COPY.connect_paystack.open}.</p>
      )}
      {card.canConnect && (state === 'none' || state === 'disconnected') && (
        <Button
          id={`paystack-connect-${id}`}
          type="button"
          onClick={() => on.connect(id)}
          onPointerEnter={on.preloadConnect}
          onFocus={on.preloadConnect}
          // Still possible while paused (decision 2), but not the card's main action then.
          variant={card.paused ? 'outline' : 'default'}
          className="self-start max-md:h-11"
        >
          <PlugIcon aria-hidden />
          {state === 'none' ? INTEGRATIONS_COPY.connect : INTEGRATIONS_COPY.connectAgain}
        </Button>
      )}
      {state === 'waiting' && p?.request && (
        <RequestActions
          request={p.request}
          canCancel={card.canConnect}
          seeRequests={seeRequests}
          actions={actions}
        />
      )}
    </section>
  )
}

/**
 * Vento Real Estate's console has Paystack off for this company (three ways to get paid, §9a):
 * the words staff chose for customers, and what still works. Nothing to press: only Vento Real
 * Estate can turn it back on.
 */
function PausedNotice({ paused }: { paused: NonNullable<PaystackCompanyCard['paused']> }) {
  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-md border border-status-amber-border bg-status-amber-bg px-3 py-2.5 text-[13px] text-status-amber-fg"
    >
      <CirclePauseIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 space-y-1 break-words">
        <p className="font-semibold">
          {PAYSTACK_PAUSED_WORDS.title}
          <span className="font-normal"> · Since {formatDate(paused.since)}</span>
        </p>
        <p>{paused.message}</p>
        <p>{PAYSTACK_PAUSED_WORDS.stillWorks}</p>
      </div>
    </div>
  )
}
