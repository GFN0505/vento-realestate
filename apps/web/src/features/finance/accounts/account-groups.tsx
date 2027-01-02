import { Link } from '@tanstack/react-router'
import {
  BALANCES_ONCE_STARTED,
  BANK_ACCOUNT_COPY,
  type BankBalances,
  type CollectionAccountRow,
  collectionAccountLabel,
  waitingForWords,
} from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { Building2Icon, ChevronRightIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { ACCOUNTS_COPY } from '../finance-words'
import { type Balances, balanceParts, companyTotalText, unfinishedText } from './account-balances'

type BankBalance = BankBalances['items'][number]

/** Under a gateway's name: what it is, in place of an account name and the letters note. */
const GATEWAY_LINE = 'Money buyers pay online, until Paystack pays it out'

type Group = { entityId: string; entityName: string; accounts: CollectionAccountRow[] }

/** The server lists by company name, then currency: one group per company, in that order. */
export function groupByCompany(rows: readonly CollectionAccountRow[]): Group[] {
  const groups: Group[] = []
  for (const row of rows) {
    const last = groups.at(-1)
    if (last?.entityId === row.entityId) last.accounts.push(row)
    else groups.push({ entityId: row.entityId, entityName: row.entityName, accounts: [row] })
  }
  return groups
}

type Props = {
  rows: readonly CollectionAccountRow[]
  balances: Balances
  /** Accounting edit: "Balances show once the books start" links to Books settings. */
  canStartBooks: boolean
  /** Opens the account's sheet (finance edit), or null to read only. */
  onOpen: ((a: CollectionAccountRow) => void) | null
  menu: (a: CollectionAccountRow) => ReactNode
  /** Under the account's name: its latest statement and balance check (Finance slice 14). */
  statement?: (a: CollectionAccountRow) => ReactNode
}

/**
 * Bank accounts by company (board Finance, accounts part): "Wema Bank · 0123456789 · NGN" and
 * whether letters and reminders show it. The full number is shown: the server gives it here.
 */
export function AccountGroups({ rows, balances, canStartBooks, onOpen, menu, statement }: Props) {
  const shown = (a: CollectionAccountRow) => balances.on && !balances.notStarted.has(a.entityId)
  return (
    <div className="flex flex-col gap-4">
      {groupByCompany(rows).map((g) => (
        <section
          key={g.entityId}
          aria-labelledby={`company-${g.entityId}`}
          className="overflow-hidden rounded-[10px] border bg-card"
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b bg-muted/40 px-4 py-2.5 sm:px-5">
            <h2
              id={`company-${g.entityId}`}
              className="flex min-w-0 items-center gap-2 font-heading font-semibold text-[14px]"
            >
              <Building2Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate" title={g.entityName}>
                {g.entityName}
              </span>
            </h2>
            <CompanyBalance group={g} balances={balances} canStartBooks={canStartBooks} />
            <CompanyUnfinished entityId={g.entityId} balances={balances} />
          </div>
          <ul className="divide-y">
            {g.accounts.map((a) => (
              <li key={a.id} className="flex flex-col">
                <div className="flex items-center gap-2 pr-2 sm:pr-3">
                  <Row
                    account={a}
                    onOpen={onOpen}
                    balance={
                      shown(a) ? (
                        <Balance balance={balances.of(a.id)} loading={balances.loading} />
                      ) : null
                    }
                  />
                  {menu(a)}
                </div>
                {/* Its own line, outside the row's button, so it can link to the statement. */}
                {statement?.(a)}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

type RowProps = {
  account: CollectionAccountRow
  onOpen: Props['onOpen']
  balance: ReactNode
}

function Row({ account: a, onOpen, balance }: RowProps) {
  const gateway = a.kind === 'gateway'
  // Below sm the balance takes its own line under the name, left-aligned (375 px).
  const body = (
    <span className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-semibold">{gateway ? collectionAccountLabel(a) : a.bankName}</span>{' '}
          {a.accountNumber && (
            <span className="font-medium tabular-nums tracking-wide">{a.accountNumber}</span>
          )}{' '}
          <span className="self-center rounded-md border px-1.5 py-0.5 font-semibold text-[11px] text-muted-foreground tabular-nums">
            {a.currency}
          </span>
        </span>{' '}
        {/* The gateway's line wraps at 375 px: it says what the account is. */}
        <span className={cn('text-muted-foreground text-xs', !gateway && 'wrap-anywhere')}>
          {/* Slice 11: the company's Paystack balance; Paystack keeps it, nobody edits it. */}
          {gateway ? GATEWAY_LINE : a.accountName}
          {/* The page says once that letters show the accounts; only the exceptions say so. */}
          {!gateway && !a.showOnLetters && ` · ${ACCOUNTS_COPY.notShown}`}
        </span>
        {/* B7: what buyers would see once the Owner approves; until then the line above stays. */}
        {a.waiting?.change === 'changed' && (
          <span className="wrap-anywhere text-muted-foreground text-xs">
            Waiting to change to: {a.waiting.proposed.bankName}{' '}
            <span className="tabular-nums">{a.waiting.proposed.accountNumber}</span> ·{' '}
            {a.waiting.proposed.accountName}
          </span>
        )}
        {a.declinedShow && (
          <span className="wrap-anywhere text-muted-foreground text-xs">
            {BANK_ACCOUNT_COPY.rejectedNew}
          </span>
        )}
      </span>
      <span className="flex flex-wrap items-center gap-2 sm:shrink-0">
        {a.archived && <StatusBadge tone="slate">Archived</StatusBadge>}
        {a.waiting && (
          <StatusBadge tone="amber">{waitingForWords(a.waiting.waitingFor)}</StatusBadge>
        )}
        {balance}
      </span>
    </span>
  )
  if (!onOpen || a.archived || gateway) {
    return (
      <div className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-3 pl-4 sm:pl-5">
        {body}
      </div>
    )
  }
  return (
    <button
      type="button"
      data-account-row={a.id}
      onClick={() => onOpen(a)}
      className="flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-md py-3 pl-4 text-left outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring sm:pl-5"
    >
      {body}
      <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground md:hidden" />
    </button>
  )
}

/** "₦612,480,150.00", foreign "£168,450.00" over "₦330,162,000.00 at booked rates". */
function Balance({ balance, loading }: { balance: BankBalance | undefined; loading: boolean }) {
  if (!balance) {
    return loading ? <Skeleton aria-hidden className="h-4 w-28" /> : null
  }
  const { own, naira } = balanceParts(balance)
  return (
    <span className="flex flex-col items-start tabular-nums sm:items-end sm:text-right">
      <span className="font-semibold text-sm">{own}</span>{' '}
      {naira && <span className="text-muted-foreground text-xs">{naira}</span>}
    </span>
  )
}

/** "₦796,701,050.00 in 2 accounts", or "Balances show once the books start". */
function CompanyBalance({
  group,
  balances,
  canStartBooks,
}: {
  group: Group
  balances: Balances
  canStartBooks: boolean
}) {
  if (!balances.on) return null
  const cls =
    'ml-auto shrink-0 pl-3 font-sans font-normal text-[13px] text-muted-foreground tabular-nums'
  if (balances.notStarted.has(group.entityId)) {
    return canStartBooks ? (
      <Link
        to="/finance/accounting/books"
        search={{ entity: group.entityId }}
        className={cn(
          cls,
          'inline-flex items-center rounded-sm text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-sm:min-h-11',
        )}
      >
        {BALANCES_ONCE_STARTED}
      </Link>
    ) : (
      <span className={cls}>{BALANCES_ONCE_STARTED}</span>
    )
  }
  const total = balances.company(group.entityId)
  if (!total) return balances.loading ? <Skeleton aria-hidden className="ml-auto h-4 w-40" /> : null
  return <span className={cls}>{companyTotalText(total)}</span>
}

/** "Still posting: 40 of 120 records", or amber "Posting stopped, so balances are missing records". */
function CompanyUnfinished({ entityId, balances }: { entityId: string; balances: Balances }) {
  const u = balances.on ? balances.unfinished(entityId) : undefined
  if (!u) return null
  const { text, stopped } = unfinishedText(u)
  return (
    <p
      className={cn(
        'basis-full text-[12px]',
        stopped ? 'font-medium text-status-amber-fg' : 'text-muted-foreground',
      )}
    >
      {text}
    </p>
  )
}
