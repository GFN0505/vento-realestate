import { Link, Outlet } from '@tanstack/react-router'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { type AccountingItem, accountingItems } from './accounting-nav'

/**
 * Finance → Accounting (`pattern` from Settings' layout, plan §7): on a computer a section list in
 * the left column beside the page, once there are two or more sections (a menu of one is
 * clutter, as in Settings); on tablets a segmented row above the page; on phones
 * `/finance/accounting` is the list itself.
 */
export function AccountingLayout() {
  const items = accountingItems(useEffectiveAccess())
  if (items.length < 2) return <Outlet />
  return (
    <div className="grid w-full items-start gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
      <div className="max-lg:hidden">
        <AccountingNav items={items} />
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <AccountingTabs items={items} />
        <Outlet />
      </div>
    </div>
  )
}

/** Tablets (md to lg), where the left column doesn't fit: the sections as a segmented row. */
function AccountingTabs({ items }: { items: readonly AccountingItem[] }) {
  return (
    <nav
      aria-label="Accounting sections"
      className="flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-[10px] border bg-card p-1 max-md:hidden lg:hidden"
    >
      {items.map((item) => (
        <Link
          key={item.key}
          to={item.to}
          // Journals has an optional entry id: a section link always opens the list.
          params={{ entryId: undefined }}
          search={(prev: { entity?: string }) => ({ entity: prev.entity })}
          preload="intent"
          activeOptions={{ includeSearch: false }}
          className="inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-lg px-3 font-medium text-[13px] text-foreground outline-hidden transition-colors hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring data-[status=active]:bg-selected data-[status=active]:font-semibold data-[status=active]:text-selected-foreground"
        >
          {item.label}
        </Link>
      ))}
    </nav>
  )
}

/** SettingsNav's card and rows (board DSAdditions "Settings navigation"), for Accounting. */
function AccountingNav({ items }: { items: readonly AccountingItem[] }) {
  return (
    <nav
      aria-label="Accounting"
      className="sticky top-[calc(var(--topbar-height)+1.75rem)] flex flex-col gap-0.5 rounded-[10px] border bg-card px-2 py-3"
    >
      <span className="px-3 pt-1 pb-2 font-bold text-[11px] text-muted-foreground uppercase tracking-[0.05em]">
        Accounting
      </span>
      {items.map((item) => (
        <Link
          key={item.key}
          to={item.to}
          // Journals has an optional entry id: a section link always opens the list.
          params={{ entryId: undefined }}
          search={(prev: { entity?: string }) => ({ entity: prev.entity })}
          preload="intent"
          activeOptions={{ includeSearch: false }}
          className="rounded-lg px-3 py-2 font-medium text-[13px] text-foreground outline-hidden transition-colors hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring data-[status=active]:bg-selected data-[status=active]:font-semibold data-[status=active]:text-selected-foreground"
        >
          {item.label}
        </Link>
      ))}
    </nav>
  )
}
