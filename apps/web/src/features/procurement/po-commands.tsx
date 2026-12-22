import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import {
  ClipboardListIcon,
  ClipboardPlusIcon,
  LoaderCircleIcon,
  PackageCheckIcon,
  PackageIcon,
} from 'lucide-react'
import { CommandGroup, CommandHint, CommandItem } from '@/components/ui/command'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canView, navItem } from '@/features/shell/nav'
import { orpc } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'

const MIN_SEARCH = 2
const FOUND = 5

/** Status words spelt out here: the shared labels would put a chunk's name in Home's first load. */
const HINT: Record<string, string> = {
  draft: 'Draft',
  approved: 'Approved',
  partially_received: 'Partly received',
  received: 'Received',
  closed: 'Closed',
  cancelled: 'Cancelled',
}

/**
 * Purchase orders in ⌘K (slice 4): a group the server searches by PO number ("PO-0007", "7") or
 * vendor name, up to 5, each opening its page. Absent without purchasing or Projects view.
 */
export function PoCommands({ search, close }: { search: string; close: () => void }) {
  const access = useEffectiveAccess()
  const router = useRouter()
  const viewable = canView(access, navItem('purchase-orders'))
  const q = useDebouncedValue(search.trim(), 200)
  const enabled = viewable && q.length >= MIN_SEARCH
  // Straight from the client, not procurement-queries: the palette's chunk then names no
  // procurement chunk in Home's first load.
  const results = useQuery({
    ...orpc.projects.po.list.queryOptions({
      input: { page: 1, pageSize: FOUND, search: q },
      staleTime: 30_000,
      placeholderData: keepPreviousData,
    }),
    enabled,
  })
  const asking = enabled && search.trim().length >= MIN_SEARCH
  const items = asking ? (results.data?.items ?? []) : []
  const searching =
    asking && (q !== search.trim() || (results.isFetching && results.isPlaceholderData))

  if (items.length === 0 && !searching) return null
  return (
    <CommandGroup heading="Purchase orders found">
      {searching && items.length === 0 && (
        <CommandItem
          value="po:searching"
          keywords={[search.trim()]}
          disabled
          className="text-muted-foreground"
        >
          <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
          Searching purchase orders…
        </CommandItem>
      )}
      {items.map((po) => (
        <CommandItem
          key={po.id}
          value={`po:${po.id}`}
          keywords={[po.reference, po.vendor.name, search.trim()]}
          className={searching ? 'opacity-60' : undefined}
          onSelect={() => {
            close()
            void router.navigate({ to: '/purchase-orders/$poId', params: { poId: po.id } })
          }}
        >
          <ClipboardListIcon aria-hidden />
          <span className="truncate">
            {po.reference} · {po.vendor.name}
          </span>
          <CommandHint>{po.waiting ? 'Waiting for approval' : HINT[po.status]}</CommandHint>
        </CommandItem>
      ))}
    </CommandGroup>
  )
}

/**
 * Purchasing's actions in ⌘K's Projects group (slice 4): **New purchase order** wherever the
 * viewer drafts POs (on a project's page, for that project; elsewhere its page asks), **Receive
 * goods** for the same people (its page picks the PO, offline too), and **Request materials** on
 * a project's page that can take one.
 */
export function ProcurementCommands({
  newPo,
  requestOn,
  projectId,
  close,
}: {
  newPo: boolean
  /** The project whose Purchases tab opens Request materials. */
  requestOn: string | undefined
  /** The project's page ⌘K was opened on, if any. */
  projectId: string | undefined
  close: () => void
}) {
  const router = useRouter()
  return (
    <>
      {requestOn && (
        <CommandItem
          value="procurement:request"
          keywords={['Request materials', 'material request site order cement rebar sand mr']}
          onSelect={() => {
            close()
            void router.navigate({
              to: '/projects/$projectId',
              params: { projectId: requestOn },
              search: (prev) => ({
                entity: (prev as { entity?: string }).entity,
                tab: 'purchases',
                request: 'new',
              }),
            })
          }}
        >
          <PackageIcon aria-hidden />
          Request materials
        </CommandItem>
      )}
      {newPo && (
        <CommandItem
          value="procurement:new-po"
          keywords={['New purchase order', 'raise po order vendor supplier buy']}
          onSelect={() => {
            close()
            void router.navigate({
              to: '/purchase-orders/$poId',
              params: { poId: 'new' },
              search: projectId ? { project: projectId } : {},
            })
          }}
        >
          <ClipboardPlusIcon aria-hidden />
          New purchase order
        </CommandItem>
      )}
      {newPo && (
        <CommandItem
          value="procurement:receive"
          keywords={['Receive goods', 'delivery delivered grn goods received note lorry truck']}
          onSelect={() => {
            close()
            void router.navigate({ to: '/goods/new' })
          }}
        >
          <PackageCheckIcon aria-hidden />
          Receive goods
        </CommandItem>
      )}
    </>
  )
}
