import { Link } from '@tanstack/react-router'
import { ArrowLeftIcon } from 'lucide-react'
import { STATEMENT_COPY } from './statement-words'

const BACK_LINK =
  'inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:-mb-3 max-md:min-h-11'

/** "← Bank accounts", keeping the company (the statement pages sit behind Bank accounts). */
export function BackToAccounts() {
  return (
    <Link
      to="/finance/bank-accounts"
      search={(prev) => ({ entity: prev.entity })}
      preload="intent"
      className={BACK_LINK}
    >
      <ArrowLeftIcon aria-hidden className="size-4" />
      {STATEMENT_COPY.back}
    </Link>
  )
}
