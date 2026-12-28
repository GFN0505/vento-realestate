import { addDays, monthEndOf, notReachedMessage } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { CalendarClockIcon } from 'lucide-react'
import { REVALUATION_COPY } from './revaluation-words'

/** Started books with no month-end yet: when the first one comes. */
export function NothingYet({ c }: { c: { startOn: string | null; lockedThrough: string | null } }) {
  const after = c.lockedThrough ?? c.startOn
  const first = after ? monthEndOf(addDays(after, 1)) : null
  return (
    <EmptyState icon={CalendarClockIcon}>
      {first ? notReachedMessage(first) : REVALUATION_COPY.noBalances}
    </EmptyState>
  )
}
