import {
  flaggedSettlementMessage,
  lastSettlementText,
  type PaystackSettlementsLine,
  SETTLEMENT_CHECK_LABELS,
  settlementCheckWords,
  settlementsFailingMessage,
} from '@vento/shared'
import { lagosDay } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { TriangleAlertIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { INTEGRATIONS_COPY } from './integrations-words'
import type { SettlementsChip } from './paystack-search'
import { readAtText, SETTLEMENTS_COPY } from './settlements-words'
import type { PaystackActions } from './use-paystack-actions'

type Props = {
  line: PaystackSettlementsLine
  entityId: string
  actions: PaystackActions
  onShow: (chip: SettlementsChip) => void
  onPreload: () => void
}

function summary(line: PaystackSettlementsLine): string {
  const { lastSettledOn: on, lastPaid: paid, lastCheck: check, flag, currency } = line
  if (!on || !paid || !check) return line.readAt ? readAtText(line.readAt) : 'No settlements yet'
  // The card carries a difference only for the flagged one; another that doesn't add up is named.
  const facts = flag?.settledOn === on ? flag : null
  const words =
    check === 'differs' && !facts
      ? SETTLEMENT_CHECK_LABELS[check].toLowerCase()
      : settlementCheckWords({ check, difference: facts?.difference ?? '0.00', currency })
  return lastSettlementText(on, paid, { check, difference: '0.00', currency }, words)
}

function Warning({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <dd className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-md border border-status-rose-border bg-status-rose-bg px-3 py-2 font-semibold text-status-rose-fg">
      <span className="flex min-w-0 items-start gap-1.5">
        <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0">{children}</span>
      </span>
      {action}
    </dd>
  )
}

/**
 * *Settlements* on a connected card (Finance slice 13 plan §7): "Last settlement 2 Jan ·
 * ₦6,968,167.00 · adds up" with **Show**; in rose, the newest settlement that doesn't add up
 * (and how many more), or that Paystack's settlements couldn't be read, with **Read settlements
 * now** for Finance create.
 */
export function SettlementsFact({ line, entityId, actions, onShow, onPreload }: Props) {
  const reads = can(useEffectiveAccess().permissions, 'finance', 'create')
  const busy = actions.pending?.kind === 'read-settlements' && actions.pending.key === entityId
  const others = line.flagged - 1
  const more = others > 0 ? ` ${others} more ${others === 1 ? 'needs' : 'need'} a look.` : ''
  const show = (chip: SettlementsChip) => (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => onShow(chip)}
      onPointerEnter={onPreload}
      onFocus={onPreload}
      aria-label={chip === 'flagged' ? 'Show flagged settlements' : 'Show settlements'}
      className="max-md:h-11"
    >
      {INTEGRATIONS_COPY.show}
    </Button>
  )
  return (
    // Stacked as *Buyers' accounts* is: the line is long, and never breaks inside "adds up".
    <div className="flex flex-col gap-1 border-t py-2 text-[13px]">
      <dt className="text-muted-foreground">{SETTLEMENTS_COPY.label}</dt>
      <dd className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 font-semibold tabular-nums">
        <span className="min-w-0">{summary(line)}</span>
        {line.lastSettledOn && !line.flag && show('all')}
      </dd>
      {line.flag && (
        <Warning action={show('flagged')}>
          {flaggedSettlementMessage(line.flag.settledOn, {
            check: line.flag.check,
            difference: line.flag.difference,
            currency: line.flag.currency,
          })}
          {more}
        </Warning>
      )}
      {line.failing && (
        <Warning
          action={
            reads && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={actions.pending !== null}
                aria-busy={busy || undefined}
                onClick={() => void actions.readSettlements(entityId)}
                className="max-md:h-11"
              >
                {SETTLEMENTS_COPY.readNow}
              </Button>
            )
          }
        >
          {settlementsFailingMessage(line.readAt ? lagosDay.format(new Date(line.readAt)) : null)}
        </Warning>
      )}
    </div>
  )
}
