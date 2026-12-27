import { addDays, isMonthEnd } from '@vento/shared'
import { dateParam, oneOf } from '@vento/ui/lib/search-params'

/*
 * Month locking's address (Finance slice 6 plan §7):
 * `/finance/accounting/month-locking?entity=&through=&sheet=lock|reopen`. `through` is the
 * month-end the card locks through (left out for the first one that can be locked); `sheet` opens
 * Lock or Reopen over the page, so Back closes it. The company is the shell's `?entity`.
 * Hand-written, read in the page's own chunk.
 */

export const CLOSE_SHEETS = ['lock', 'reopen'] as const
export type CloseSheet = (typeof CLOSE_SHEETS)[number]

export type CloseSearch = { through?: string; sheet?: CloseSheet }

export function validateCloseSearch(search: Record<string, unknown>): CloseSearch {
  const through = dateParam(search.through)
  return {
    through: through && isMonthEnd(through) ? through : undefined,
    sheet: oneOf(search.sheet, CLOSE_SHEETS),
  }
}

/**
 * The month-end the card is about: the address's when it can be locked, else the first that
 * can, else (nothing ended yet) the month after the lock, whose checklist is starting.
 */
export function throughOf(
  search: CloseSearch,
  company: { lockable: readonly string[]; firstLockableOn: string | null },
): string | null {
  if (search.through && company.lockable.includes(search.through)) return search.through
  const first = company.lockable[0]
  if (first) return first
  return company.firstLockableOn ? addDays(company.firstLockableOn, -1) : null
}
