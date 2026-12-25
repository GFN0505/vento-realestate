import { Link } from '@tanstack/react-router'
import { PageHeader } from '@vento/ui/components/page-header'
import { ChevronRightIcon } from 'lucide-react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { accountingItems } from './accounting-nav'

/**
 * Phones, with two or more sections (Settings' phone list): one 44 px+ card per section. With one
 * section `/finance/accounting` opens it directly, so this never shows a list of one.
 */
export function AccountingIndex() {
  usePageTitle('Accounting', { module: 'finance' })
  const items = accountingItems(useEffectiveAccess())
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Accounting" description="The books, one company at a time" />
      <ul className="flex flex-col gap-2.5">
        {items.map((item) => (
          <li key={item.key}>
            <Link
              to={item.to}
              // Journals has an optional entry id: a section link always opens the list.
              params={{ entryId: undefined }}
              search={(prev: { entity?: string }) => ({ entity: prev.entity })}
              preload="intent"
              className="flex min-h-14 items-center gap-3 rounded-[14px] border bg-card px-3.5 py-3 outline-hidden active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-semibold text-sm">{item.label}</span>
                <span className="text-muted-foreground text-xs">{item.summary}</span>
              </span>
              <ChevronRightIcon aria-hidden className="size-4 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
