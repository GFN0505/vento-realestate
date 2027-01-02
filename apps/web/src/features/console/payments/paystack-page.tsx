import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import type { PaystackStopRow, PaystackSwitchState } from '@vento/shared/console'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { PageSkeleton } from '@vento/ui/shell/page-skeleton'
import { TeamPagination } from '@vento/ui/team/pagination'
import { Button } from '@vento/ui/ui/button'
import { PauseCircleIcon, PlayIcon, PowerIcon, PowerOffIcon } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { ActivityItem, formatWhen } from '../activity/activity-item'
import { useConsoleTitle } from '../shell/use-console-title'
import { CardNote, DetailCard } from '../ui/detail-card'
import { ListError } from '../ui/list-states'
import { count, plural } from '../words'
import { StartSheet, StopSheet, SwitchSheet } from './paystack-sheets'
import { paystackStopsQuery, paystackSwitchesQuery, STOPS_PAGE_SIZE } from './queries'

type Sheet =
  | { kind: 'switch'; turnOn: boolean }
  | { kind: 'stop' }
  | { kind: 'start'; stop: PaystackStopRow }

/**
 * Payments → Paystack on or off (three ways to get paid, plan §9a; B6): all Paystack for
 * everyone, Vento's Paystack (read-only until it exists), and companies paused one by one. Each
 * change takes effect at once; money already on its way is still recorded.
 */
export function PaystackPage() {
  useConsoleTitle('Paystack on or off')
  const search = useSearch({ from: '/console/payments/' })
  const navigate = useNavigate()
  const page = search.page ?? 1
  const switches = useQuery(paystackSwitchesQuery())
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const stopsHeading = useRef<HTMLSpanElement>(null)
  const close = () => setSheet(null)

  if (!switches.data) {
    if (switches.isError) {
      return (
        <ListError
          what="Paystack on or off"
          onRetry={() => void switches.refetch()}
          retrying={switches.isFetching}
        />
      )
    }
    return <PageSkeleton />
  }
  const s = switches.data
  return (
    <div className="flex flex-col gap-5">
      <div className="min-w-0">
        <h1
          tabIndex={-1}
          className="font-heading font-semibold text-[22px] leading-tight tracking-[-0.02em] sm:text-2xl"
        >
          Paystack on or off
        </h1>
        <p className="mt-1 max-w-prose text-[13px] text-muted-foreground">
          Pausing stops new card payments and new buyer accounts through Paystack at once. Money
          already on its way is still checked and recorded, and buyers are shown the company's bank
          account instead.
        </p>
      </div>
      {!s.all.isOn && (
        <EveryoneOffBanner
          since={s.all.changedAt}
          onTurnOn={() => setSheet({ kind: 'switch', turnOn: true })}
        />
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <SwitchCard
          title="All Paystack, everyone"
          what={`Every company's Paystack · ${plural(s.connected, 'company', 'companies')} connected now`}
          state={s.all}
          seen="Companies see"
          action={
            s.all.isOn ? (
              <Button
                variant="destructive"
                onClick={() => setSheet({ kind: 'switch', turnOn: false })}
                className="max-sm:h-11"
              >
                <PowerOffIcon aria-hidden />
                Turn off for everyone
              </Button>
            ) : (
              <Button
                onClick={() => setSheet({ kind: 'switch', turnOn: true })}
                className="max-sm:h-11"
              >
                <PowerIcon aria-hidden />
                Turn on for everyone
              </Button>
            )
          }
        />
        <SwitchCard
          title="Vento Real Estate's Paystack, everyone"
          what="Collecting for companies through Vento Real Estate's own Paystack account"
          state={s.vento}
          seen="Companies see"
          notInUse={!s.vento.available}
          note="Nothing uses it yet. Its switch arrives with Vento Real Estate's Paystack."
        />
      </div>
      <DetailCard
        title={
          <span ref={stopsHeading} tabIndex={-1} className="outline-hidden">
            Companies paused · {count(s.stopped)}
          </span>
        }
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => setSheet({ kind: 'stop' })}
            className="max-sm:h-11"
          >
            <PauseCircleIcon aria-hidden />
            Pause a company
          </Button>
        }
        flush
      >
        <StopList
          page={page}
          onPage={(next, replace = false) => {
            void navigate({
              to: '/console/payments',
              search: { page: next },
              resetScroll: false,
              replace,
            })
            // Focus follows the move to the top of the list (ui review nit).
            if (!replace) stopsHeading.current?.focus()
          }}
          onStart={(stop) => setSheet({ kind: 'start', stop })}
        />
      </DetailCard>
      <DetailCard title="Recent changes">
        {s.recentChanges.length === 0 ? (
          <CardNote>No changes yet.</CardNote>
        ) : (
          <ul className="break-words">
            {s.recentChanges.map((row) => (
              <ActivityItem key={row.id} row={row} showOrganization />
            ))}
          </ul>
        )}
        <Link
          to="/console/activity"
          search={{ kind: 'paystack' }}
          className="mt-2 inline-flex min-h-11 items-center font-medium text-[13px] text-link underline-offset-4 hover:underline md:min-h-8"
        >
          See all Paystack activity
        </Link>
      </DetailCard>
      {sheet?.kind === 'switch' && <SwitchSheet turnOn={sheet.turnOn} onClose={close} />}
      {sheet?.kind === 'stop' && <StopSheet onClose={close} />}
      {sheet?.kind === 'start' && <StartSheet stop={sheet.stop} onClose={close} />}
    </div>
  )
}

/** Everyone's Paystack is off (U3): said at the top of the page, with the way back on. */
function EveryoneOffBanner({ since, onTurnOn }: { since: string | null; onTurnOn: () => void }) {
  return (
    <div
      role="status"
      className="flex flex-col gap-3 rounded-[10px] border border-status-rose-border bg-status-rose-bg px-4 py-3 text-[13px] text-status-rose-fg sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="flex min-w-0 items-start gap-2 break-words">
        <PowerOffIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>
          Paystack is off for every company{since ? ` since ${formatWhen(since)}` : ''}. Buyers
          can't pay by card.
        </span>
      </p>
      <Button onClick={onTurnOn} className="shrink-0 max-sm:h-11">
        <PowerIcon aria-hidden />
        Turn on for everyone
      </Button>
    </div>
  )
}

function SwitchCard({
  title,
  what,
  state,
  seen,
  action,
  note,
  notInUse = false,
}: {
  title: string
  what: string
  state: PaystackSwitchState
  /** "Companies see" (U2): the customer words, apart from the staff reason. */
  seen: string
  action?: ReactNode
  note?: string
  /** Vento Real Estate's Paystack before V4 (U4): nothing to switch yet. */
  notInUse?: boolean
}) {
  const badge = notInUse ? (
    <StatusBadge tone="slate">Not in use</StatusBadge>
  ) : (
    <StatusBadge tone={state.isOn ? 'emerald' : 'rose'}>{state.isOn ? 'On' : 'Off'}</StatusBadge>
  )
  return (
    <DetailCard title={title} actions={badge}>
      <div className="flex flex-col gap-3 break-words py-1 text-[13px]">
        <p className="text-muted-foreground">{what}</p>
        {state.changedAt ? (
          <div className="space-y-0.5">
            <p>
              {state.isOn ? 'On' : 'Off'} since {formatWhen(state.changedAt)} ·{' '}
              {state.byName ?? 'Vento Real Estate'}
            </p>
            <p className="text-muted-foreground">Staff reason: “{state.reason}”</p>
          </div>
        ) : notInUse ? null : (
          <p className="text-muted-foreground">Never changed.</p>
        )}
        {!state.isOn && state.customerMessage && (
          <p>
            <span className="text-muted-foreground">{seen}: </span>“{state.customerMessage}”
          </p>
        )}
        {note && <p className="text-muted-foreground">{note}</p>}
        {action && <div>{action}</div>}
      </div>
    </DetailCard>
  )
}

function StopList({
  page,
  onPage,
  onStart,
}: {
  page: number
  onPage: (page: number, replace?: boolean) => void
  onStart: (stop: PaystackStopRow) => void
}) {
  const stops = useQuery(paystackStopsQuery(page))
  const last = stops.data ? Math.max(1, Math.ceil(stops.data.total / STOPS_PAGE_SIZE)) : 1
  // A page past the end (?page=99, or the last row turned back on) moves to the last one (T6).
  useEffect(() => {
    if (stops.data && !stops.isPlaceholderData && page > last) onPage(last, true)
  }, [stops.data, stops.isPlaceholderData, page, last, onPage])
  if (!stops.data) {
    return (
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 text-muted-foreground text-xs sm:px-[18px]">
        {stops.isError ? (
          <>
            <span role="alert">Paused companies couldn't load.</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void stops.refetch()}
              disabled={stops.isFetching}
              className="max-sm:h-11"
            >
              Try again
            </Button>
          </>
        ) : (
          'Loading…'
        )}
      </div>
    )
  }
  if (stops.data.total === 0) {
    return (
      <CardNote>
        <span className="block px-4 py-1 sm:px-[18px]">
          No company is paused. Pausing one stops its card payments and new buyer accounts through
          Paystack, whatever Paystack it uses.
        </span>
      </CardNote>
    )
  }
  return (
    <div className="flex flex-col">
      <ul>
        {stops.data.items.map((stop) => (
          <li
            key={stop.id}
            data-testid="paystack-stop"
            className="flex flex-col gap-2 border-t px-4 py-3 text-[13px] first:border-t-0 sm:flex-row sm:items-start sm:justify-between sm:px-[18px]"
          >
            <div className="min-w-0 space-y-0.5 break-words">
              <p className="font-semibold">{stop.company.name}</p>
              <Link
                to="/console/organizations/$organizationId"
                params={{ organizationId: stop.organization.id }}
                className="inline-flex min-h-11 items-center text-link underline-offset-4 hover:underline md:min-h-0"
              >
                {stop.organization.name}
              </Link>
              <p className="text-muted-foreground">
                Paused {formatWhen(stop.since)} · {stop.byName ?? 'Vento Real Estate'}
                {stop.connected ? '' : ' · not connected now'}
              </p>
              <p className="text-muted-foreground">Staff reason: “{stop.reason}”</p>
              <p>
                <span className="text-muted-foreground">The company sees: </span>“
                {stop.customerMessage}”
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => onStart(stop)}
              className="shrink-0 max-sm:h-11"
            >
              <PlayIcon aria-hidden />
              Turn back on<span className="sr-only"> for {stop.company.name}</span>
            </Button>
          </li>
        ))}
      </ul>
      <div className="px-4 pb-3 sm:px-[18px]">
        <TeamPagination
          page={page}
          pageSize={STOPS_PAGE_SIZE}
          total={stops.data.total}
          onPage={onPage}
        />
      </div>
    </div>
  )
}
