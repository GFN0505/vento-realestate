import type { PaystackCompanyCard } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Button } from '@vento/ui/ui/button'
import type { ReactNode } from 'react'
import { Fact, WebhookAddress } from './card-parts'
import {
  buyersText,
  INTEGRATIONS_COPY,
  keyText,
  modeText,
  paystackSaid,
  webhookText,
} from './integrations-words'

type Connection = NonNullable<PaystackCompanyCard['connection']>

type Props = {
  connection: Connection
  /** **Show**: the buyers' accounts panel, on Need attention when some do. */
  onShowAccounts: () => void
  onPreloadAccounts: () => void
  /** Slice 12: the *Payments* line, under Webhooks. */
  payments?: ReactNode
}

/**
 * A live connection's facts (board SetIntegrations' rows): the mode and key, webhooks, payments, where it
 * settles, the webhook address and the buyers' accounts. A test key carries an amber *Test* and
 * then just "Key ••••a91c".
 */
export function LiveFacts({ connection: c, onShowAccounts, onPreloadAccounts, payments }: Props) {
  const webhooks = webhookText(c)
  const buyers = buyersText(c)
  const counted = c.dva.status === 'available' && c.virtualAccounts.needed > 0
  return (
    <dl>
      <Fact label="Mode">
        <span className="inline-flex flex-wrap items-center justify-end gap-2">
          {c.mode === 'test' && <StatusBadge tone="amber">Test</StatusBadge>}
          <span className="tabular-nums">
            {c.mode === 'test' ? keyText(c.keyLast4) : modeText(c.mode, c.keyLast4)}
          </span>
        </span>
      </Fact>
      <Fact label="Webhooks" className={webhooks.quiet ? 'text-status-rose-fg' : undefined}>
        {webhooks.text}
      </Fact>
      {payments}
      <Fact label="Settles to">{c.settlesTo.label}</Fact>
      <WebhookAddress url={c.webhookUrl} mode={c.mode} reachable={c.webhookReachable} />
      <div className="flex flex-col gap-1.5 border-t py-2 text-[13px]">
        <dt className="text-muted-foreground">Buyers' accounts</dt>
        <dd className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <span className="min-w-0 font-semibold tabular-nums">
            {buyers.text}
            {buyers.attention && (
              <span className="font-semibold text-status-amber-fg"> · {buyers.attention}</span>
            )}
          </span>
          {paystackSaid(c.dva) && (
            <span className="basis-full text-muted-foreground text-xs">{paystackSaid(c.dva)}</span>
          )}
          {counted && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onShowAccounts}
              onPointerEnter={onPreloadAccounts}
              onFocus={onPreloadAccounts}
              className="max-md:h-11"
            >
              {INTEGRATIONS_COPY.show}
            </Button>
          )}
        </dd>
      </div>
    </dl>
  )
}
