import { useQuery } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { LoaderCircleIcon, PackageIcon } from 'lucide-react'
import { CommandGroup, CommandHint, CommandItem } from '@/components/ui/command'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canView, navItem } from '@/features/shell/nav'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { materialOptionsQuery } from './rates-queries'
import { naira } from './rates-words'

const MIN_SEARCH = 2

/**
 * Materials in ⌘K (slice 3): a group the server searches by name, each with its latest price;
 * picking one opens its sheet on Material rates. ("Go to Material rates" comes from the
 * navigation registry, **Add quote** from Projects' commands.)
 */
export function MaterialCommands({ search, close }: { search: string; close: () => void }) {
  const access = useEffectiveAccess()
  const router = useRouter()
  const viewable = canView(access, navItem('rates'))
  const q = useDebouncedValue(search.trim(), 200)
  const enabled = viewable && q.length >= MIN_SEARCH
  const results = useQuery({ ...materialOptionsQuery(q), enabled })
  const asking = enabled && search.trim().length >= MIN_SEARCH
  const items = asking ? (results.data?.items ?? []) : []
  const searching =
    asking && (q !== search.trim() || (results.isFetching && results.isPlaceholderData))
  if (items.length === 0 && !searching) return null
  return (
    <CommandGroup heading="Materials found">
      {searching && items.length === 0 && (
        <CommandItem
          value="material:searching"
          keywords={[search.trim()]}
          disabled
          className="text-muted-foreground"
        >
          <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
          Searching materials…
        </CommandItem>
      )}
      {items.map((m) => (
        <CommandItem
          key={m.id}
          value={`material:${m.id}`}
          keywords={[m.name, search.trim()]}
          className={searching ? 'opacity-60' : undefined}
          onSelect={() => {
            close()
            void router.navigate({ to: '/material-rates', search: { material: m.id } })
          }}
        >
          <PackageIcon aria-hidden />
          <span className="truncate">{m.name}</span>
          <CommandHint>
            {m.latest ? `${naira(m.latest.rate)} / ${m.unit}` : `per ${m.unit}`}
          </CommandHint>
        </CommandItem>
      ))}
    </CommandGroup>
  )
}
