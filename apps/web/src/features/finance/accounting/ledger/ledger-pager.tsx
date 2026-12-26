import { Button } from '@vento/ui/ui/button'
import { ChevronLeftIcon, ChevronRightIcon, ChevronsRightIcon } from 'lucide-react'
import { LEDGER_PAGE_SIZE, lastPage } from './ledger-queries'
import { LEDGER_COPY, linesText } from './ledger-words'

type Props = { page: number; total: number; onPage: (page: number) => void }

/** "51–100 of 120" · Previous · Next · **Latest** (the last page: the newest lines). */
export function LedgerPager({ page, total, onPage }: Props) {
  if (total <= LEDGER_PAGE_SIZE) return null
  const last = lastPage(total)
  return (
    <nav
      aria-label="Pages"
      className="flex flex-wrap items-center justify-between gap-3 text-[13px]"
    >
      <span className="text-muted-foreground tabular-nums">
        {linesText(page, LEDGER_PAGE_SIZE, total)}
      </span>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          className="max-md:h-11"
        >
          <ChevronLeftIcon aria-hidden />
          Previous
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= last}
          onClick={() => onPage(page + 1)}
          className="max-md:h-11"
        >
          Next
          <ChevronRightIcon aria-hidden />
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= last}
          onClick={() => onPage(last)}
          className="max-md:h-11"
        >
          {LEDGER_COPY.latest}
          <ChevronsRightIcon aria-hidden />
        </Button>
      </div>
    </nav>
  )
}
