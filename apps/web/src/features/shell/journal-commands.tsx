import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { CommandGroup, CommandHint, CommandItem } from '@vento/ui/ui/command'
import { BookOpenTextIcon } from 'lucide-react'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { orpc } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { JE_ROW } from './journal-row'

/** "JE-0214", "je 214", "JE214": a journal entry's number (decision 0065), as "JE-0214". */
export function journalNumberOf(search: string): string | null {
  const m = /^je[\s-]?(\d{1,6})$/i.exec(search.trim())
  return m?.[1] ? `JE-${m[1].padStart(4, '0')}` : null
}

/**
 * ⌘K's "Open JE-0214", "in Victoria Gardens Dev. Ltd" muted after it (Finance slice 4 plan §7):
 * typing a JE number with a company picked finds that entry in its books (numbers restart per
 * company, so never across companies). Shown only to someone who can open Accounting (the
 * caller checks).
 *
 * The row is there from the keystroke that makes a number, under one value, and ranks first, so
 * cmdk highlights it itself (and the input's active option stays true). Before the read lands,
 * Enter waits for it; a number the books don't have drops the row.
 */
export function JournalCommands({ search, close }: { search: string; close: () => void }) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const company = useCurrentEntity().entity
  const typed = journalNumberOf(search)
  const number = useDebouncedValue(typed, 200)
  const options = (q: string) =>
    orpc.accounting.journals.list.queryOptions({
      input: { entityId: company?.id ?? '', q, page: 1, pageSize: 1 },
      staleTime: 30_000,
    })
  const read = useQuery({ ...options(number ?? ''), enabled: Boolean(company && number) })
  const settled = number === typed && read.isSuccess && !read.isFetching
  const found = settled ? read.data.items.find((e) => e.number === typed) : undefined
  if (!company || !typed || (settled && !found)) return null
  const entity = (prev: unknown) => (prev as { entity?: string }).entity
  // Enter before the read lands waits for it: the entry if the books have it, else Journals
  // searched for the number.
  const go = async () => {
    close()
    const entry =
      found ??
      (await queryClient.fetchQuery(options(typed)).catch(() => undefined))?.items.find(
        (e) => e.number === typed,
      )
    await router.navigate({
      to: '/finance/accounting/journals/{-$entryId}',
      params: { entryId: entry?.id },
      search: (prev) => (entry ? { entity: entity(prev) } : { entity: entity(prev), q: typed }),
    })
  }
  return (
    <CommandGroup heading="Journal entries">
      <CommandItem
        value={`${JE_ROW}${typed}`}
        keywords={[`Open ${typed}`, typed, search.trim(), found?.description ?? '']}
        onSelect={() => void go()}
        className={found ? undefined : 'opacity-60'}
      >
        <BookOpenTextIcon aria-hidden />
        <span className="shrink-0">Open {typed}</span>{' '}
        <CommandHint className="min-w-0 shrink truncate">in {company.name}</CommandHint>
      </CommandItem>
    </CommandGroup>
  )
}
