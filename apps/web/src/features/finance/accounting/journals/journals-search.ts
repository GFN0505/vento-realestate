import {
  EARLIEST_DATE,
  JOURNAL_SEARCH_MAX,
  JOURNAL_SOURCE_FILTERS,
  type JournalSourceFilter,
} from '@vento/shared'
import { dateParam, oneOf, pageParam, textParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Journals' address (Finance slice 4 plan §7):
 * `/finance/accounting/journals?from=2026-12-01&to=2026-12-25&source=receipts&q=RCT-0031&sort=posted&page=2`,
 * and an entry at `/finance/accounting/journals/<id>?page=2` (its lines' page). Entry date, all
 * sources and every date are the bare address. The company is the shell's `?entity`.
 * Slice 5 (plan §7): `drafts=draft|sent` shows the Drafts or Waiting for approval chip instead of
 * posted entries, and `journal=new|<draftId>` opens the Manual journal sheet over the list. On an
 * entry, `sheet=reverse` opens Reverse journal (PR 4).
 * Hand-written, read in the pages' own chunk: the route takes the address as typed.
 */

export type JournalsSearch = {
  /** Entry date on or after. */
  from?: string
  /** Entry date on or before. */
  to?: string
  source?: JournalSourceFilter
  /** A JE, RCT, GRN or SUB number. */
  q?: string
  /** Order posted (JE number); entry date is the bare address. */
  sort?: 'posted'
  /** The list's page, or on an entry its lines' page. */
  page?: number
  /** The Drafts (`draft`) or Waiting for approval (`sent`) chip. */
  drafts?: 'draft' | 'sent'
  /** The Manual journal sheet: a new journal, or a draft by id. */
  journal?: string
  /** On an entry: the Reverse journal sheet. */
  sheet?: 'reverse'
}

/** A typed `?q=214` arrives as a number: still a search. */
const searchText = (value: unknown) =>
  textParam(typeof value === 'number' ? String(value) : value, JOURNAL_SEARCH_MAX)

/** A real date the books can hold: the API refuses one before 1900, so it's never sent. */
const bookDate = (value: unknown) => {
  const date = dateParam(value)
  return date && date >= EARLIEST_DATE ? date : undefined
}

export function validateJournalsSearch(search: Record<string, unknown>): JournalsSearch {
  const from = bookDate(search.from)
  const to = bookDate(search.to)
  // A hand-edited period the wrong way round is ignored rather than refused.
  const ordered = from && to && from > to ? {} : { from, to }
  return {
    ...ordered,
    source: oneOf(search.source, JOURNAL_SOURCE_FILTERS),
    q: searchText(search.q),
    sort: oneOf(search.sort, ['posted'] as const),
    page: pageParam(search.page),
    drafts: oneOf(search.drafts, ['draft', 'sent'] as const),
    journal: search.journal === 'new' ? 'new' : uuidParam(search.journal),
    sheet: oneOf(search.sheet, ['reverse'] as const),
  }
}

/** Anything narrowing the list (the order isn't a filter). */
export const isFiltered = (s: JournalsSearch): boolean => Boolean(s.from || s.to || s.source || s.q)
