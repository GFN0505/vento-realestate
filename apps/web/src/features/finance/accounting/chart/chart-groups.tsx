import {
  ACCOUNT_CLASS_LABELS,
  ACCOUNT_CLASSES,
  type AccountClass,
  type AccountRow,
} from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { AccountRowMenu, type RowMenuProps } from './account-row-menu'
import { AccountBadges, AccountName, InCompany } from './chart-cells'
import { rolesLine, SUBTYPE_LABELS } from './chart-words'

type Group = { cls: AccountClass; accounts: AccountRow[] }

/** The server lists by code; groups in class order (Assets … Costs), codes kept in order. */
export function groupByClass(rows: readonly AccountRow[]): Group[] {
  return ACCOUNT_CLASSES.map((cls) => ({
    cls,
    accounts: rows.filter((r) => r.class === cls),
  })).filter((g) => g.accounts.length > 0)
}

export type GroupsProps = Omit<RowMenuProps, 'account'> & {
  rows: readonly AccountRow[]
  phone: boolean
  /** Every match is on this page: only then does a class's count mean its total. */
  complete: boolean
}

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-3'
const td = 'px-3 py-2.5 align-middle first:pl-5 last:pr-3'

/**
 * The chart by class (`pattern`: Bank accounts' group cards, plan §7): a table per class on a
 * computer (Code · Name · Type · In this company · ⋯), stacked cards on phones. A bank account's
 * own ledger account sits indented under its parent.
 */
export function ChartGroups({ rows, phone, complete, ...menu }: GroupsProps) {
  return (
    <div className="flex flex-col gap-4">
      {groupByClass(rows).map((g) => (
        <section
          key={g.cls}
          aria-labelledby={`class-${g.cls}`}
          className="overflow-hidden rounded-[10px] border bg-card"
        >
          <h2
            id={`class-${g.cls}`}
            className="flex items-baseline gap-2 border-b bg-muted/40 px-4 py-2.5 font-heading font-semibold text-[14px] sm:px-5"
          >
            {ACCOUNT_CLASS_LABELS[g.cls]}
            {complete && (
              <span className="font-medium font-sans text-muted-foreground text-xs tabular-nums">
                {g.accounts.length}
              </span>
            )}
          </h2>
          {phone ? (
            <ul className="divide-y">
              {g.accounts.map((a) => (
                <Card key={a.id} account={a} {...menu} />
              ))}
            </ul>
          ) : (
            <Table accounts={g.accounts} labelledBy={`class-${g.cls}`} {...menu} />
          )}
        </section>
      ))}
    </div>
  )
}

function Table({
  accounts,
  labelledBy,
  ...menu
}: Omit<RowMenuProps, 'account'> & { accounts: AccountRow[]; labelledBy: string }) {
  return (
    <table aria-labelledby={labelledBy} className="w-full table-fixed text-sm">
      <colgroup>
        <col className="w-28" />
        <col />
        <col className="hidden lg:table-column lg:w-48" />
        <col className="w-44" />
        <col className="w-12" />
      </colgroup>
      <thead className="border-b">
        <tr>
          <th scope="col" className={th}>
            Code
          </th>
          <th scope="col" className={th}>
            Name
          </th>
          <th scope="col" className={cn(th, 'max-lg:hidden')}>
            Type
          </th>
          <th scope="col" className={th}>
            {menu.chosen ? 'In this company' : 'Companies'}
          </th>
          <th scope="col" className={th}>
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody className="divide-y">
        {accounts.map((a) => (
          <tr
            key={a.id}
            aria-busy={menu.actions.busy.has(a.id) || undefined}
            className={cn(
              'transition-[background-color,opacity] hover:bg-muted/50',
              menu.actions.busy.has(a.id) && 'opacity-60',
            )}
          >
            <td className={cn(td, 'font-medium tabular-nums', a.bankAccount && 'first:pl-9')}>
              {a.code}
            </td>
            <td className={td}>
              <AccountName account={a} />
            </td>
            <td className={cn(td, 'text-muted-foreground max-lg:hidden')}>
              {SUBTYPE_LABELS[a.subtype]}
            </td>
            <td className={td}>
              <InCompany account={a} companies={menu.companies} chosen={menu.chosen} />
            </td>
            <td className={cn(td, 'text-right')}>
              <AccountRowMenu account={a} {...menu} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Phones: code and name on one line, the badges and company state under, ⋯ as a 44 px button. */
function Card({ account: a, ...menu }: RowMenuProps) {
  const busy = menu.actions.busy.has(a.id)
  const roles = rolesLine(a.roles, a.name)
  return (
    <li
      aria-busy={busy || undefined}
      className={cn(
        'flex items-start gap-2 py-3 pr-1.5 pl-4 transition-opacity',
        a.bankAccount && 'pl-8',
        busy && 'opacity-60',
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1 pt-0.5">
        <span className="flex min-w-0 items-baseline gap-2 text-sm">
          <span className="shrink-0 font-medium tabular-nums">{a.code}</span>
          <span className="min-w-0 break-words font-semibold">{a.name}</span>
        </span>
        <AccountBadges account={a} />
        {roles && <span className="text-muted-foreground text-xs">{roles}</span>}
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-xs">
          {SUBTYPE_LABELS[a.subtype]}
          <span aria-hidden>·</span>
          <InCompany account={a} companies={menu.companies} chosen={menu.chosen} />
        </span>
      </div>
      <AccountRowMenu account={a} {...menu} />
    </li>
  )
}
