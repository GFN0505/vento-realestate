import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { RESCHEDULE_WORDS } from '@vento/shared'
import { uuidParam } from '@vento/ui/lib/search-params'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import { CalendarSyncIcon } from 'lucide-react'
import {
  type PickerSource,
  SubscriptionPicker,
} from '@/features/finance/record/subscription-picker'
import { orpc } from '@/lib/orpc'
import { subscriptionsRoute } from '../subscriptions-route'
import type { ReschedulePickProps } from './reschedule-pick-lazy'

/** Pick-sheet words this plan adds (logged in CHANGES). */
export const PICK_WORDS = {
  description: 'Pick the sale to reschedule.',
  noMatch: (q: string) =>
    q ? `No active subscription matches “${q}”.` : 'No active subscriptions to reschedule.',
} as const

/**
 * Active sales only, in the shell's company and project, up to 8 with how much is paid: the
 * newest show before anything is typed, so a phone can pick with one tap.
 */
const useActiveSales: PickerSource = (q, enabled) => {
  const shell = subscriptionsRoute.useSearch() as { entity?: string; project?: string }
  const found = useQuery({
    ...orpc.sales.subscriptions.list.queryOptions({
      input: {
        q: q || undefined,
        chip: 'active',
        entityId: uuidParam(shell.entity),
        projectId: uuidParam(shell.project),
        page: 1,
        pageSize: 8,
        sort: 'subscribed',
        dir: 'desc',
      },
      staleTime: 30_000,
      placeholderData: keepPreviousData,
    }),
    enabled,
  })
  return {
    items: (found.data?.items ?? []).map((s) => ({
      id: s.id,
      title: s.buyer.name,
      line: `${s.number} · ${s.project.name} ${s.unit.number}`,
      aside: { label: 'Paid', value: `${s.percentPaid}%` },
    })),
    fetching: found.isFetching,
    error: found.isError ? found.error : null,
  }
}

/**
 * ⌘K **Reschedule plan** away from a sale (Sales slice 8 plan §6): a small sheet over
 * Subscriptions (`?sheet=reschedule-pick`) with the receipts' picker over active sales; picking
 * one opens that sale on its Reschedule plan sheet.
 */
export function ReschedulePickSheet({ open, onPick, onClose }: ReschedulePickProps) {
  const height = useVisualViewportHeight(open)
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      {open && (
        <SheetFrame
          height={height}
          title={RESCHEDULE_WORDS.title}
          description={PICK_WORDS.description}
          lead={<CalendarSyncIcon aria-hidden className="size-5 text-muted-foreground" />}
        >
          <SubscriptionPicker
            onPick={(id) => onPick(id)}
            useFound={useActiveSales}
            noMatch={PICK_WORDS.noMatch}
            min={0}
          />
        </SheetFrame>
      )}
    </Sheet>
  )
}
