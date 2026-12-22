import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { ClipboardCheckIcon, LoaderCircleIcon } from 'lucide-react'
import { CommandGroup, CommandHint, CommandItem } from '@/components/ui/command'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canView, navItem } from '@/features/shell/nav'
import { orpc } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'

const MIN_SEARCH = 2

/** "Vendor", "Contractor" or both. Spelt out here: importing the catalog for two words would put
 * its chunk's name in Home's first load (the palette's preload list). */
const roleHint = (roles: readonly string[]) =>
  roles.includes('contractor')
    ? roles.includes('vendor')
      ? 'Vendor and contractor'
      : 'Contractor'
    : 'Vendor'
const FOUND = 5

/**
 * Vendors in ⌘K (slice 4): a group the server searches by name (up to 5), each opening its
 * profile. Absent without procurement or Projects view. ("Go to Vendors" comes from the
 * navigation registry, **Add vendor** from Projects' commands.)
 */
export function VendorCommands({ search, close }: { search: string; close: () => void }) {
  const access = useEffectiveAccess()
  const router = useRouter()
  const viewable = canView(access, navItem('vendors'))
  const q = useDebouncedValue(search.trim(), 200)
  const enabled = viewable && q.length >= MIN_SEARCH
  // Straight from the client, not vendors-queries: the palette's chunk then names no vendors
  // chunk in Home's first load.
  const results = useQuery({
    ...orpc.projects.vendors.list.queryOptions({
      input: { page: 1, pageSize: FOUND, search: q, archived: false },
      staleTime: 30_000,
      placeholderData: keepPreviousData,
    }),
    enabled,
  })
  const asking = enabled && search.trim().length >= MIN_SEARCH
  const items = asking ? (results.data?.items ?? []) : []
  const searching =
    asking && (q !== search.trim() || (results.isFetching && results.isPlaceholderData))
  const go = (fn: () => void) => () => {
    close()
    fn()
  }

  if (items.length === 0 && !searching) return null
  return (
    <CommandGroup heading="Vendors found">
      {searching && items.length === 0 && (
        <CommandItem
          value="vendor:searching"
          keywords={[search.trim()]}
          disabled
          className="text-muted-foreground"
        >
          <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
          Searching vendors…
        </CommandItem>
      )}
      {items.map((v) => (
        <CommandItem
          key={v.id}
          value={`vendor:${v.id}`}
          keywords={[v.name, search.trim()]}
          className={searching ? 'opacity-60' : undefined}
          onSelect={go(
            () => void router.navigate({ to: '/vendors/{-$vendorId}', params: { vendorId: v.id } }),
          )}
        >
          <ClipboardCheckIcon aria-hidden />
          <span className="truncate">{v.name}</span>
          <CommandHint>{roleHint(v.roles)}</CommandHint>
        </CommandItem>
      ))}
    </CommandGroup>
  )
}
