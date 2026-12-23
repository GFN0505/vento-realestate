import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import {
  CalendarClockIcon,
  FileSignatureIcon,
  LoaderCircleIcon,
  ReceiptTextIcon,
  TimerIcon,
} from 'lucide-react'
import { CommandGroup, CommandHint, CommandItem } from '@/components/ui/command'
import { orpc } from '@/lib/orpc'
import { RescheduleCommand } from './reschedule-command'

const FOUND = 5

type Go = (fn: () => Promise<void>) => () => void

/**
 * Slice 3 in ⌘K (plan §7): **Go to Subscriptions**, **Go to Overdue buyers** (slice 7, where
 * Log call and Send reminder start), and for Sales create **New subscription** and
 * **Reserve a unit** (a sheet over Units: pick one of the available units, then reserve it), and
 * for Sales edit with `finance` **Reschedule plan** (slice 8). Kept apart from the subscriptions
 * feature: the palette's chunk names no Sales chunk in Home's first load.
 */
export function SubscriptionCommandItems({
  go,
  canCreate,
  canEdit,
  overdue,
}: {
  go: Go
  canCreate: boolean
  /** Slice 8: Sales edit, for **Reschedule plan**. */
  canEdit: boolean
  /** Slice 7: payments' ageing (`finance`) is on, so Overdue buyers exists. */
  overdue: boolean
}) {
  const router = useRouter()
  const subscriptions = (search: Record<string, string | undefined>) =>
    router.navigate({
      to: '/sales/subscriptions/{-$subscriptionId}',
      params: { subscriptionId: undefined },
      search: (prev) => ({ entity: prev.entity, project: prev.project, ...search }),
    })
  return (
    <>
      <CommandItem
        value="sales:subscriptions"
        keywords={['Go to Subscriptions', 'sales subscriptions offers sold contracts SUB']}
        onSelect={go(() => subscriptions({}))}
      >
        <FileSignatureIcon aria-hidden />
        Go to Subscriptions
      </CommandItem>
      {overdue && (
        <CommandItem
          value="sales:overdue"
          keywords={[
            'Go to Overdue buyers',
            'overdue arrears delinquency debtors late payers chase log call send reminder statement',
          ]}
          onSelect={go(() =>
            router.navigate({
              to: '/sales/overdue',
              search: (prev) => ({ entity: prev.entity, project: prev.project }),
            }),
          )}
        >
          <CalendarClockIcon aria-hidden />
          Go to Overdue buyers
        </CommandItem>
      )}
      {canCreate && (
        <CommandItem
          value="sales:new-subscription"
          keywords={['New subscription', 'sell a unit start sale offer letter payment plan']}
          onSelect={go(() => subscriptions({ sheet: 'new' }))}
        >
          <ReceiptTextIcon aria-hidden />
          New subscription
        </CommandItem>
      )}
      {canCreate && (
        <CommandItem
          value="sales:reserve"
          keywords={['Reserve a unit', 'hold a unit for a buyer reservation']}
          onSelect={go(() =>
            router.navigate({
              to: '/sales/units',
              search: (prev) => ({
                entity: prev.entity,
                project: prev.project,
                sheet: 'reserve',
              }),
            }),
          )}
        >
          <TimerIcon aria-hidden />
          Reserve a unit
        </CommandItem>
      )}
      <RescheduleCommand canEdit={canEdit} finance={overdue} go={go} />
    </>
  )
}

/** Subscriptions the server finds by number, buyer or unit: "SUB-0142 · Adaeze Okonkwo". */
export function SubscriptionsFound({
  q,
  search,
  asking,
  go,
}: {
  q: string
  search: string
  asking: boolean
  go: Go
}) {
  const router = useRouter()
  const results = useQuery({
    ...orpc.sales.subscriptions.list.queryOptions({
      input: { q, page: 1, pageSize: FOUND, sort: 'subscribed', dir: 'desc' },
      staleTime: 30_000,
      placeholderData: keepPreviousData,
    }),
    enabled: asking,
  })
  const items = asking ? (results.data?.items ?? []) : []
  const searching =
    asking && (q !== search.trim() || (results.isFetching && results.isPlaceholderData))
  if (items.length === 0 && !searching) return null
  return (
    <CommandGroup heading="Subscriptions found">
      {searching && items.length === 0 && (
        <CommandItem
          value="sub:searching"
          keywords={[search.trim()]}
          disabled
          className="text-muted-foreground"
        >
          <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
          Searching subscriptions…
        </CommandItem>
      )}
      {items.map((s) => (
        <CommandItem
          key={s.id}
          value={`sub:${s.id}`}
          keywords={[`${s.number} ${s.buyer.name} ${s.unit.number}`, search.trim()]}
          className={searching ? 'opacity-60' : undefined}
          onSelect={go(() =>
            router.navigate({
              to: '/sales/subscriptions/{-$subscriptionId}',
              params: { subscriptionId: s.id },
            }),
          )}
        >
          <FileSignatureIcon aria-hidden />
          <span className="truncate">
            {s.number} · {s.buyer.name}
          </span>
          <CommandHint>{s.unit.number}</CommandHint>
        </CommandItem>
      ))}
    </CommandGroup>
  )
}
