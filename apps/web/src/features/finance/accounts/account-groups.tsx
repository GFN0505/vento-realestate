import type { CollectionAccountRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Building2Icon, ChevronRightIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { ACCOUNTS_COPY } from '../finance-words'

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
  /** Opens the account's sheet (finance edit), or null to read only. */
  onOpen: ((a: CollectionAccountRow) => void) | null
  menu: (a: CollectionAccountRow) => ReactNode
}

/**
 * Bank accounts by company (board Finance, accounts part): "Wema Bank · 0123456789 · NGN" and
 * whether letters and reminders show it. The full number is shown: the server gives it here.
 */
export function AccountGroups({ rows, onOpen, menu }: Props) {
  return (
    <div className="flex flex-col gap-4">
      {groupByCompany(rows).map((g) => (
        <section
          key={g.entityId}
          aria-labelledby={`company-${g.entityId}`}
          className="overflow-hidden rounded-[10px] border bg-card"
        >
          <h2
            id={`company-${g.entityId}`}
            className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2.5 font-heading font-semibold text-[14px] sm:px-5"
          >
            <Building2Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate">{g.entityName}</span>
          </h2>
          <ul className="divide-y">
            {g.accounts.map((a) => (
              <li key={a.id} className="flex items-center gap-2 pr-2 sm:pr-3">
                <Row account={a} onOpen={onOpen} />
                {menu(a)}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

function Row({ account: a, onOpen }: { account: CollectionAccountRow; onOpen: Props['onOpen'] }) {
  const body = (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-semibold">{a.bankName}</span>
          <span className="font-medium tabular-nums tracking-wide">{a.accountNumber}</span>
        </span>
        <span className="truncate text-muted-foreground text-xs">
          {a.accountName}
          {/* The page says once that letters show the accounts; only the exceptions say so. */}
          {!a.showOnLetters && ` · ${ACCOUNTS_COPY.notShown}`}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {a.archived && <StatusBadge tone="slate">Archived</StatusBadge>}
        <span className="rounded-md border px-1.5 py-0.5 font-semibold text-[11px] text-muted-foreground tabular-nums">
          {a.currency}
        </span>
      </span>
    </>
  )
  if (!onOpen || a.archived) {
    return (
      <div className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-3 pl-4 sm:pl-5">
        {body}
      </div>
    )
  }
  return (
    <button
      type="button"
      onClick={() => onOpen(a)}
      aria-label={`${a.bankName} ${a.accountNumber}, ${a.currency}`}
      className="flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-md py-3 pl-4 text-left outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring sm:pl-5"
    >
      {body}
      <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground md:hidden" />
    </button>
  )
}
