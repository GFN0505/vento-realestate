import type { RevaluationCompany } from '@vento/shared'
import { useState } from 'react'
import { dateOf, nextToRevalue, type RevaluationSearch } from './revaluation-search'

/**
 * The date on screen. The address's when it can be revalued; otherwise the page's own choice
 * (the oldest month-end not revalued), pinned the first time it's made. So a run landing for
 * that date (from ⌘K, where the address names none) never moves the page on to the next month:
 * the person stays on what they just posted. Null until the company reads, or with no date yet.
 */
export function useRevaluationDate(
  search: Pick<RevaluationSearch, 'on'>,
  company: Pick<RevaluationCompany, 'dates' | 'startOn'> | undefined,
): string | null {
  const asked = search.on && company && dateOf(search, company) === search.on ? search.on : null
  const chosen = company ? nextToRevalue(company) : null
  const [pinned, setPinned] = useState<string | null>(null)
  if (pinned === null && chosen !== null) setPinned(chosen)
  return asked ?? pinned ?? chosen
}
