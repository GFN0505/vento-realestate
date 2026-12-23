import { useQuery } from '@tanstack/react-query'
import { useRouter, useRouterState } from '@tanstack/react-router'
import { CalendarSyncIcon } from 'lucide-react'
import { CommandHint, CommandItem } from '@/components/ui/command'
import { orpc } from '@/lib/orpc'
import { useOverlayHistory } from '@/lib/overlay-history'

const ROUTE = '/_app/_shell/sales/subscriptions/{-$subscriptionId}'

/**
 * `RESCHEDULE_WORDS.command`, spelt out: the shared words carry decimal maths, and the palette's
 * chunk stays light (as the segments in sales-commands.tsx). A test keeps the two the same.
 */
export const RESCHEDULE_COMMAND = 'Reschedule plan'

export type RescheduleTarget = { kind: 'here'; subscriptionId: string } | { kind: 'pick' } | null

/**
 * Where ⌘K **Reschedule plan** goes (Sales slice 8 plan §6): Sales edit with `finance` only. On a
 * sale that can be rescheduled, its own sheet; anywhere else (or on a sale that can't), the
 * picker over Subscriptions.
 */
export function rescheduleTarget(input: {
  canEdit: boolean
  finance: boolean
  /** The sale whose page ⌘K was opened on, and whether it can be rescheduled now. */
  sale: { id: string; canReschedule: boolean } | null
}): RescheduleTarget {
  if (!input.canEdit || !input.finance) return null
  if (input.sale?.canReschedule) return { kind: 'here', subscriptionId: input.sale.id }
  return { kind: 'pick' }
}

/** The sale page's id when that's where ⌘K was opened. */
function useSalePageId(): string | undefined {
  return useRouterState({
    select: (s) => s.matches.find((m) => m.routeId === ROUTE)?.params.subscriptionId,
  })
}

export function RescheduleCommand({
  canEdit,
  finance,
  go,
}: {
  canEdit: boolean
  finance: boolean
  go: (fn: () => Promise<void>) => () => void
}) {
  const router = useRouter()
  const overlay = useOverlayHistory()
  const saleId = useSalePageId()
  // Read from the page's cache, never fetched here: the palette makes no request for it.
  const sale = useQuery({
    ...orpc.sales.subscriptions.get.queryOptions({ input: { id: saleId ?? '' } }),
    enabled: false,
  }).data
  const target = rescheduleTarget({
    canEdit,
    finance,
    sale: saleId && sale ? { id: saleId, canReschedule: sale.can.reschedule } : null,
  })
  if (!target) return null
  const open = async () => {
    const navigation = router.navigate({
      to: '/sales/subscriptions/{-$subscriptionId}',
      params: { subscriptionId: target.kind === 'here' ? target.subscriptionId : undefined },
      search: (prev) => ({
        entity: prev.entity,
        project: prev.project,
        sheet: target.kind === 'here' ? 'reschedule' : 'reschedule-pick',
      }),
    })
    overlay.opened(navigation)
    await navigation
  }
  return (
    <CommandItem
      value="sales:reschedule"
      keywords={[
        RESCHEDULE_COMMAND,
        'reschedule restructure payment plan spread balance more months new schedule arrears',
      ]}
      onSelect={go(open)}
    >
      <CalendarSyncIcon aria-hidden />
      {RESCHEDULE_COMMAND}
      {/* Which sale it opens on: "SUB-0098". */}
      {target.kind === 'here' && sale && <CommandHint>{sale.number}</CommandHint>}
    </CommandItem>
  )
}
