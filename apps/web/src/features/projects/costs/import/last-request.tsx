import type { BoqImportJob } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { SeeRequest } from '../pending-parts'

type LastRequest = NonNullable<BoqImportJob['lastRequest']>

/**
 * Why an import sent for approval is the maker's again (decision 0038): who rejected it and
 * what they said, that it ran out, or that they cancelled it. Facts first, no blame.
 */
export function lastRequestLine(last: LastRequest): string {
  if (last.status === 'expired') {
    return `The approval ran out on ${formatDate(last.at)}. Send it again when you're ready.`
  }
  if (last.status === 'cancelled') return 'You cancelled the request.'
  const who = last.by ? `Rejected by ${last.by.name}` : 'The request was rejected'
  return last.comment ? `${who}: “${last.comment}”` : `${who}.`
}

/** The line, and **See the request** (the maker's own, in My requests). */
export function LastRequestNote({ last, className }: { last: LastRequest; className?: string }) {
  return (
    <span className={cn('flex flex-wrap items-center gap-x-1 gap-y-0.5', className)}>
      {/* A rejection is an outcome: it reads in rose, as the history chip does. */}
      <span
        className={cn(
          'wrap-anywhere',
          last.status === 'rejected' && 'font-semibold text-status-rose-fg',
        )}
      >
        {lastRequestLine(last)}
      </span>
      <SeeRequest requestId={last.requestId} mine />
    </span>
  )
}
