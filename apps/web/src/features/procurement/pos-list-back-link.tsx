import { Link } from '@tanstack/react-router'
import { ArrowLeftIcon } from 'lucide-react'
import { lastPosList } from './pos-list-return'

/** "← Purchase orders": the list with the chip, search and page it was left on. */
export function PosListBackLink({ className }: { className: string }) {
  return (
    <Link to="/purchase-orders" search={lastPosList()} preload="intent" className={className}>
      <ArrowLeftIcon aria-hidden className="size-4" />
      Purchase orders
    </Link>
  )
}
