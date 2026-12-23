import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useRouter, useRouterState } from '@tanstack/react-router'
import {
  Building2Icon,
  FileCheckIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FileUserIcon,
  LayoutGridIcon,
  LoaderCircleIcon,
  PlusIcon,
  SendIcon,
  TagIcon,
  TagsIcon,
  UserIcon,
  UserPlusIcon,
  UsersIcon,
} from 'lucide-react'
import { CommandGroup, CommandHint, CommandItem } from '@/components/ui/command'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canViewModule } from '@/features/shell/nav'
import { orpc } from '@/lib/orpc'
import { can } from '@/lib/permissions'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { useOpenSend } from './applications/use-open-send'
import { canImportSales } from './register-import/register-access'
import { SubscriptionCommandItems, SubscriptionsFound } from './subscription-commands'

const MIN_SEARCH = 2
const FOUND = 5

/**
 * What a found buyer answers to in ⌘K's own matching: the name, the email and the phone as
 * people type it ("+234 805 118 2290" and "0805 118 2290"). Kept stable rather than only the
 * search, because cmdk scores an item when it appears and a result kept from the last search
 * would otherwise stay hidden for the next one.
 */
export function buyerKeywords(
  buyer: { name: string; email: string | null; phone: string | null },
  search: string,
): string[] {
  const words = [buyer.name, search.trim()]
  if (buyer.email) words.push(buyer.email)
  const digits = buyer.phone?.replace(/\D/g, '') ?? ''
  if (digits) {
    words.push(digits)
    // A Nigerian number as written at home: 0 and the 10 digits, grouped 4 · 3 · 4.
    const local = /^234(\d{10})$/.exec(digits)?.[1]
    if (local)
      words.push(`0${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`, `0${local}`)
    const national = digits.replace(/^(234|44|1)/, '')
    words.push(`${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`)
  }
  return words
}

/**
 * "Diaspora · UK". Spelt out here: importing the catalog for a few words would put its chunk's
 * name in Home's first load (the palette's preload list).
 */
const SEGMENTS: Record<string, string> = {
  local: 'Local',
  diaspora_uk: 'Diaspora · UK',
  diaspora_us: 'Diaspora · US',
  diaspora_ca: 'Diaspora · Canada',
  diaspora_uae: 'Diaspora · UAE',
  other: 'Diaspora · other',
}

/** The project page's id when that's where ⌘K was opened. */
function useProjectPageId(): string | undefined {
  return useRouterState({
    select: (s) =>
      s.matches.find((m) => m.routeId === '/_app/_shell/projects/$projectId')?.params.projectId,
  })
}

/**
 * Sales in ⌘K (slice 1 plan §7, slice 2 plan §7, slice 3 plan §7): **Go to Units**, **Go to Price
 * lists**, **Go to Buyers**, **Go to Applications** and **Send application form** (slice 4, behind
 * `sales.applications`), the subscription commands, **Share price sheet** (the shell's project, or pick one), **Add
 * units** and **Add buyer** (Sales create), **New price list** (Sales edit), on a project's page
 * **Add units to this project**, units the server finds by number ("A-14 · Victoria Gardens
 * Phase 2") and buyers by name, phone or email ("Chidi Eze · Diaspora · UK").
 * "Go to Contacts" comes from the navigation registry. ID numbers are never searchable here.
 */
export function SalesCommands({ search, close }: { search: string; close: () => void }) {
  const access = useEffectiveAccess()
  const router = useRouter()
  const viewable = canViewModule(access, 'sales')
  const canCreate = viewable && can(access.permissions, 'sales', 'create')
  const canEdit = viewable && can(access.permissions, 'sales', 'edit')
  // Slice 5: Owners and Admins only, with Excel import.
  const canImport = viewable && canImportSales(access)
  const projectId = useProjectPageId()
  // Slice 4: the application form has its own flag.
  const applications = viewable && access.features.has('sales.applications')
  const openSend = useOpenSend()
  const q = useDebouncedValue(search.trim(), 200)
  const enabled = viewable && q.length >= MIN_SEARCH
  // Straight from the client: the palette's chunk names no Sales chunk in Home's first load.
  const results = useQuery({
    ...orpc.sales.units.list.queryOptions({
      input: { q, page: 1, pageSize: FOUND, sort: 'number', dir: 'asc' },
      staleTime: 30_000,
      placeholderData: keepPreviousData,
    }),
    enabled,
  })
  const buyerResults = useQuery({
    ...orpc.sales.buyers.list.queryOptions({
      input: { q, page: 1, pageSize: FOUND, archived: false, sort: 'name', dir: 'asc' },
      staleTime: 30_000,
      placeholderData: keepPreviousData,
    }),
    enabled,
  })
  const asking = enabled && search.trim().length >= MIN_SEARCH
  const units = asking ? (results.data?.items ?? []) : []
  const buyers = asking ? (buyerResults.data?.items ?? []) : []
  const typing = q !== search.trim()
  const searching = asking && (typing || (results.isFetching && results.isPlaceholderData))
  const searchingBuyers =
    asking && (typing || (buyerResults.isFetching && buyerResults.isPlaceholderData))
  const go = (fn: () => Promise<void>) => () => {
    close()
    void fn()
  }
  if (!viewable) return null
  return (
    <>
      <CommandGroup heading="Sales">
        <CommandItem
          value="sales:units"
          keywords={['Go to Units', 'sales units availability grid plots houses flats']}
          onSelect={go(() => router.navigate({ to: '/sales/units' }))}
        >
          <LayoutGridIcon aria-hidden />
          Go to Units
        </CommandItem>
        <CommandItem
          value="sales:price-lists"
          keywords={['Go to Price lists', 'sales prices phase price list']}
          onSelect={go(() => router.navigate({ to: '/sales/price-lists' }))}
        >
          <TagsIcon aria-hidden />
          Go to Price lists
        </CommandItem>
        <CommandItem
          value="sales:buyers"
          keywords={['Go to Buyers', 'sales buyers customers kyc diaspora']}
          onSelect={go(() => router.navigate({ to: '/sales/buyers' }))}
        >
          <UsersIcon aria-hidden />
          Go to Buyers
        </CommandItem>
        {applications && (
          <CommandItem
            value="sales:applications"
            keywords={['Go to Applications', 'application forms prospects to review kyc']}
            onSelect={go(() =>
              router.navigate({
                to: '/sales/applications/{-$applicationId}',
                params: { applicationId: undefined },
                search: (prev) => ({ entity: prev.entity, project: prev.project }),
              }),
            )}
          >
            <FileUserIcon aria-hidden />
            Go to Applications
          </CommandItem>
        )}
        {applications && (
          <CommandItem
            value="sales:applications-to-review"
            keywords={['Review applications', 'applications to review accept decline new buyer']}
            onSelect={go(() =>
              router.navigate({
                to: '/sales/applications/{-$applicationId}',
                params: { applicationId: undefined },
                search: (prev) => ({
                  entity: prev.entity,
                  project: prev.project,
                  chip: 'to_review' as const,
                }),
              }),
            )}
          >
            <FileCheckIcon aria-hidden />
            Review applications
          </CommandItem>
        )}
        {applications && canCreate && (
          <CommandItem
            value="sales:send-application"
            keywords={[
              'Send application form',
              'application link prospect whatsapp kyc form print blank form walk-in',
            ]}
            onSelect={go(async () => openSend({ project: projectId }))}
          >
            <SendIcon aria-hidden />
            Send application form
          </CommandItem>
        )}
        <SubscriptionCommandItems
          go={go}
          canCreate={canCreate}
          canEdit={canEdit}
          overdue={access.features.has('finance')}
        />
        <CommandItem
          value="sales:price-sheet"
          keywords={['Share price sheet', 'availability prices pdf whatsapp link what is left']}
          onSelect={go(() =>
            router.navigate({
              to: '/sales/units',
              // The shell's company and project stay: the sheet is that project's.
              search: (prev) => ({
                entity: prev.entity,
                project: prev.project,
                sheet: 'price-sheet',
              }),
            }),
          )}
        >
          <FileTextIcon aria-hidden />
          Share price sheet
        </CommandItem>
        {canCreate && (
          <CommandItem
            value="sales:add-buyer"
            keywords={['Add buyer', 'new buyer customer client person company']}
            onSelect={go(() => router.navigate({ to: '/sales/buyers', search: { sheet: 'add' } }))}
          >
            <UserPlusIcon aria-hidden />
            Add buyer
          </CommandItem>
        )}
        {canCreate && projectId && (
          <CommandItem
            value="sales:add-units-here"
            keywords={['Add units to this project', 'bulk create units blocks plots houses']}
            onSelect={go(() =>
              router.navigate({
                to: '/projects/$projectId',
                params: { projectId },
                search: (prev) => ({
                  entity: (prev as { entity?: string }).entity,
                  tab: 'units',
                  units: 'add',
                }),
              }),
            )}
          >
            <PlusIcon aria-hidden />
            Add units to this project
          </CommandItem>
        )}
        {canCreate && !projectId && (
          <CommandItem
            value="sales:add-units"
            keywords={['Add units', 'bulk create units blocks plots houses flats new unit']}
            onSelect={go(() => router.navigate({ to: '/sales/units', search: { sheet: 'add' } }))}
          >
            <PlusIcon aria-hidden />
            Add units
          </CommandItem>
        )}
        {canImport && (
          <CommandItem
            value="sales:import-register"
            keywords={[
              'Import sales register',
              'excel spreadsheet upload existing sales buyers paid to date go live migrate',
            ]}
            onSelect={go(() =>
              router.navigate({
                to: '/sales/import',
                // The project page's project, else the top bar's: the import is for one project.
                search: (prev) => ({
                  entity: (prev as { entity?: string }).entity,
                  project: projectId ?? (prev as { project?: string }).project,
                }),
              }),
            )}
          >
            <FileSpreadsheetIcon aria-hidden />
            Import sales register
          </CommandItem>
        )}
        {canEdit && (
          <CommandItem
            value="sales:new-price-list"
            keywords={['New price list', 'prices phase schedule next phase price increase']}
            onSelect={go(() =>
              router.navigate({
                to: '/sales/price-lists',
                search: { ...(projectId && { project: projectId }), sheet: 'new' },
              }),
            )}
          >
            <TagIcon aria-hidden />
            New price list
          </CommandItem>
        )}
      </CommandGroup>
      {(units.length > 0 || searching) && (
        <CommandGroup heading="Units found">
          {searching && units.length === 0 && (
            <CommandItem
              value="unit:searching"
              keywords={[search.trim()]}
              disabled
              className="text-muted-foreground"
            >
              <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
              Searching units…
            </CommandItem>
          )}
          {units.map((unit) => (
            <CommandItem
              key={unit.id}
              value={`unit:${unit.id}`}
              keywords={[`${unit.number} ${unit.project.name}`, search.trim()]}
              className={searching ? 'opacity-60' : undefined}
              onSelect={go(() =>
                router.navigate({ to: '/sales/units/$unitId', params: { unitId: unit.id } }),
              )}
            >
              <Building2Icon aria-hidden />
              <span className="truncate">
                {unit.number} · {unit.project.name}
              </span>
              <CommandHint>{unit.type.name}</CommandHint>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
      <SubscriptionsFound q={q} search={search} asking={asking} go={go} />
      {(buyers.length > 0 || searchingBuyers) && (
        <CommandGroup heading="Buyers found">
          {searchingBuyers && buyers.length === 0 && (
            <CommandItem
              value="buyer:searching"
              keywords={[search.trim()]}
              disabled
              className="text-muted-foreground"
            >
              <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
              Searching buyers…
            </CommandItem>
          )}
          {buyers.map((buyer) => {
            const segment = buyer.segment ? SEGMENTS[buyer.segment] : undefined
            return (
              <CommandItem
                key={buyer.id}
                value={`buyer:${buyer.id}`}
                keywords={buyerKeywords(buyer, search)}
                className={searchingBuyers ? 'opacity-60' : undefined}
                onSelect={go(() =>
                  router.navigate({
                    to: '/contacts/{-$contactId}',
                    params: { contactId: buyer.id },
                    search: { from: 'buyers' },
                  }),
                )}
              >
                <UserIcon aria-hidden />
                <span className="truncate">
                  {buyer.name}
                  {segment && ` · ${segment}`}
                </span>
              </CommandItem>
            )
          })}
        </CommandGroup>
      )}
    </>
  )
}
