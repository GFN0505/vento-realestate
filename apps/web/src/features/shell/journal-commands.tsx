import { useQuery } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { CommandGroup, CommandHint, CommandItem } from '@vento/ui/ui/command'
import { BookOpenTextIcon } from 'lucide-react'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { orpc } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'

/** "JE-0214", "je 214", "JE214": a journal entry's number (decision 0065), as "JE-0214". */
export function journalNumberOf(search: string): string | null {
  const m = /^je[\s-]?(\d{1,6})$/i.exec(search.trim())
  return m?.[1] ? `JE-${m[1].padStart(4, '0')}` : null
}

/**
 * ⌘K's "Open JE-0214", "in Victoria Gardens Dev. Ltd" muted after it (Finance slice 4 plan §7): typing a JE
 * number with a company picked finds that entry in its books (numbers restart per company, so
 * never across companies). Shown only to someone who can open Accounting (the caller checks).
 */
export function JournalCommands({ search, close }: { search: string; close: () => void }) {
  const router = useRouter()
  const company = useCurrentEntity().entity
  const number = journalNumberOf(useDebouncedValue(search, 200))
  const found = useQuery({
    ...orpc.accounting.journals.list.queryOptions({
      input: { entityId: company?.id ?? '', q: number ?? '', page: 1, pageSize: 1 },
      staleTime: 30_000,
    }),
    enabled: Boolean(company && number),
  }).data?.items[0]
  if (!company || !number || !found || found.number !== number) return null
  return (
    <CommandGroup heading="Journal entries">
      <CommandItem
        // The typed words ride in the value: "JE0001" retyped as "je 1" still matches.
        value={`je:${found.id} ${search.trim()}`}
        keywords={[`Open ${found.number}`, found.number, search.trim(), found.description]}
        onSelect={() => {
          close()
          void router.navigate({
            to: '/finance/accounting/journals/{-$entryId}',
            params: { entryId: found.id },
            search: (prev) => ({ entity: (prev as { entity?: string }).entity }),
          })
        }}
      >
        <BookOpenTextIcon aria-hidden />
        <span className="shrink-0">Open {found.number}</span>{' '}
        <CommandHint className="min-w-0 shrink truncate">in {company.name}</CommandHint>
      </CommandItem>
    </CommandGroup>
  )
}
