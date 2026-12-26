import { useQuery } from '@tanstack/react-query'
import {
  type DraftList,
  JOURNAL_SEARCH_MAX,
  JOURNALS_SEARCH_PLACEHOLDER,
  type JournalList,
  lagosTodayIso,
  ledgerPresets,
} from '@vento/shared'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { NativeSelect } from '@vento/ui/components/native-select'
import { SearchField } from '@vento/ui/components/search-field'
import { useEffect, useMemo, useRef } from 'react'
import { organizationQuery } from '@/features/organization/profile/organization-queries'
import { CHIP_ROW } from '@/features/projects/costs/chip-row'
import { PeriodPicker } from '../period-picker'
import type { JournalsSearch } from './journals-search'
import { CHIP_DRAFTS, JOURNALS_COPY, type JournalChip, journalChips } from './journals-words'
import type { useJournalsAddress } from './use-journals-address'

type Props = {
  search: JournalsSearch
  data: JournalList | undefined
  /** The Drafts and Waiting for approval chips' counts. */
  drafts: DraftList['counts'] | undefined
  address: ReturnType<typeof useJournalsAddress>
  /** What the search box shows: the address's reference, or words that never reach it. */
  query: { value: string | undefined; onSearch: (q: string | undefined) => void }
}

/** The chip the address shows: a draft status, a source, or All. */
function chipOf(search: JournalsSearch): JournalChip {
  if (search.drafts) return search.drafts === 'draft' ? 'drafts' : 'waiting'
  return search.source ?? 'all'
}

/**
 * Search by reference first; the period and the sort share the next place (one row on a phone);
 * the source chips with their counts under them, then Drafts and Waiting for approval. On those
 * two the search and period, which only posted entries have, give way to a line saying why.
 * Everything but free words lives in the address.
 */
export function JournalsToolbar({ search, data, drafts, address, query }: Props) {
  const fyStart = useQuery(organizationQuery()).data?.financialYearStartMonth ?? 1
  const startOn = data?.books.ledgerStartOn ?? null
  const presets = useMemo(
    () => ledgerPresets(lagosTodayIso(), startOn, fyStart),
    [startOn, fyStart],
  )
  const chip = chipOf(search)
  // A phone's chip row scrolls: the chosen one (Waiting, from a link) comes into the middle,
  // clear of the row's edge fade, count and all.
  const chips = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs again when another chip is chosen
  useEffect(() => {
    chips.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
  }, [chip])
  return (
    <div className="flex flex-col gap-2">
      {search.drafts ? (
        <p className="flex min-h-9 items-center text-muted-foreground text-sm">
          {JOURNALS_COPY.draftsNote}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <SearchField
            id="journals-search"
            value={query.value}
            onSearch={query.onSearch}
            label={JOURNALS_COPY.searchLabel}
            placeholder={JOURNALS_SEARCH_PLACEHOLDER}
            maxLength={JOURNAL_SEARCH_MAX}
            className="w-full shrink-0 sm:w-72"
          />
          <div className="flex min-w-0 gap-2 max-sm:w-full">
            <PeriodPicker
              value={{ from: search.from, to: search.to }}
              onChange={(p) => address.filter({ from: p.from, to: p.to })}
              presets={presets}
              allowAll
              className="min-w-0 flex-1 sm:w-56 sm:flex-none"
            />
            <SortSelect value={search.sort} onChange={(sort) => address.filter({ sort })} />
          </div>
        </div>
      )}
      <div ref={chips} className="contents">
        <FilterChips<JournalChip>
          label={JOURNALS_COPY.sourceLabel}
          chips={journalChips(data?.counts, drafts)}
          value={chip}
          onChange={(next) =>
            next === 'drafts' || next === 'waiting'
              ? address.filter({ drafts: CHIP_DRAFTS[next], source: undefined })
              : address.filter({ drafts: undefined, source: next === 'all' ? undefined : next })
          }
          className={CHIP_ROW}
        />
      </div>
    </div>
  )
}

/** "Sort: Entry date", compact; a phone drops the word to keep the period's room. */
function SortSelect({
  value,
  onChange,
}: {
  value: 'posted' | undefined
  onChange: (sort: 'posted' | undefined) => void
}) {
  return (
    <div className="relative w-[9.5rem] shrink-0 sm:w-44">
      <span
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-3 z-10 -translate-y-1/2 text-base text-muted-foreground max-sm:hidden md:text-sm"
      >
        {JOURNALS_COPY.sortLabel}:
      </span>
      <NativeSelect
        aria-label={JOURNALS_COPY.sortLabel}
        value={value ?? 'date'}
        onChange={(e) => onChange(e.target.value === 'posted' ? 'posted' : undefined)}
        className="max-sm:h-11 sm:pl-12"
      >
        <option value="date">{JOURNALS_COPY.sortDate}</option>
        <option value="posted">{JOURNALS_COPY.sortPosted}</option>
      </NativeSelect>
    </div>
  )
}
