import { useQuery } from '@tanstack/react-query'
import { useRouter, useRouterState } from '@tanstack/react-router'
import { PROJECT_STATUS_LABELS } from '@vento/shared'
import { useMe } from '@vento/ui/account/use-me'
import { CommandGroup, CommandHint, CommandItem } from '@vento/ui/ui/command'
import {
  Building2Icon,
  FileSpreadsheetIcon,
  FlagIcon,
  FolderPlusIcon,
  LoaderCircleIcon,
  MapPinIcon,
  NotebookPenIcon,
  PackagePlusIcon,
  TableIcon,
  TrendingUpIcon,
  TriangleAlertIcon,
  UserPlusIcon,
} from 'lucide-react'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { parcelQuery } from '@/features/land/parcels-queries'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { PoCommands, ProcurementCommands } from '@/features/procurement/po-commands'
import { canView, canViewModule, navItem } from '@/features/shell/nav'
import { canAddDiary, canViewDiary } from '@/features/site-diary/feed/diary-access'
import { VendorCommands } from '@/features/vendors/vendor-commands'
import { canCreateProjects } from '@/lib/can-create-projects'
import { useOverlayHistory } from '@/lib/overlay-history'
import { can } from '@/lib/permissions'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { projectOptionsQuery, projectQuery } from './projects-queries'

const MIN_SEARCH = 2

type Props = { search: string; close: () => void }

/** The project page's id when that's where ⌘K was opened. */
function useProjectPageId(): string | undefined {
  return useRouterState({
    select: (s) =>
      s.matches.find((m) => m.routeId === '/_app/_shell/projects/$projectId')?.params.projectId,
  })
}

/** The parcel page's parcel when that's where ⌘K was opened (its cached `parcels.get`). */
function useParcelPage() {
  const parcelId = useRouterState({
    select: (s) =>
      s.matches.find((m) => m.routeId === '/_app/_shell/land/$parcelId')?.params.parcelId,
  })
  return useQuery({ ...parcelQuery(parcelId ?? ''), enabled: false }).data
}

/**
 * Projects in ⌘K (plan §8; slice 3 plan §9): **New project**; with BoQ and budget **Add quote**,
 * and **Add BoQ item** on a project's page; with the site diary **Add diary entry** (on this
 * project from its page) and **Open issues** (this project's, else all); on a project's page
 * **Update progress** and **Add milestone** when it allows them; on a parcel's page that can take one, **Start a project on
 * this parcel**; and a Projects group the server searches by name, within
 * the switcher's company; with procurement **Add vendor**, **New purchase order**, **Request
 * materials** on a project's page, and vendors and POs found by name or number (slice 4).
 * ("Go to Projects" and "Go to Vendors" come from the navigation registry.)
 */
export function ProjectCommands({ search, close }: Props) {
  const access = useEffectiveAccess()
  const me = useMe()
  const router = useRouter()
  const entity = useCurrentEntity()
  const viewable = canViewModule(access, 'projects')
  const canCreate = viewable && canCreateProjects(access.permissions, me)
  const projectId = useProjectPageId()
  const page = useQuery({ ...projectQuery(projectId ?? ''), enabled: false }).data
  const editable = page !== undefined && page.readOnly === null && page.can.edit
  const diary = viewable && canViewDiary(access)
  const addEntry = diary && canAddDiary(access) && (page === undefined || page.readOnly === null)
  // Slice 3: Add quote anywhere, Add BoQ item on a project's page (projects.create).
  const costs =
    viewable &&
    access.features.has('projects.costs') &&
    can(access.permissions, 'projects', 'create')
  const addItem = costs && projectId !== undefined && page?.costs != null && page.readOnly === null
  const importBoq = addItem && access.features.has('platform.import')
  // Slice 4: Add vendor wherever the Vendors page is (projects.create, limits or not).
  const addVendor =
    canView(access, navItem('vendors')) && can(access.permissions, 'projects', 'create')
  // Slice 4: New purchase order anywhere (its page asks which project), Request materials on a
  // project's page that can take one (both projects.create).
  const newPo = addVendor
  const requestHere =
    newPo && projectId !== undefined && page?.costs != null && page.readOnly === null
  const parcel = useParcelPage()
  const overlay = useOverlayHistory()
  // Same rule as the parcel's ⋯ item: an archived parcel can't be linked.
  const startOn = canCreate && parcel && parcel.readOnly === null ? parcel : null
  const q = useDebouncedValue(search.trim(), 200)
  const enabled = viewable && q.length >= MIN_SEARCH
  const entityId = entity.entity && !entity.locked ? entity.entity.id : undefined
  const results = useQuery({ ...projectOptionsQuery(entityId, q), enabled })
  const asking = enabled && search.trim().length >= MIN_SEARCH
  const projects = asking ? (results.data?.items ?? []) : []
  const searching =
    asking && (q !== search.trim() || (results.isFetching && results.isPlaceholderData))
  const go = (fn: () => void) => () => {
    close()
    fn()
  }
  const onPage = (sheet: 'progress' | 'milestone') =>
    go(
      () =>
        void router.navigate({
          to: '/projects/$projectId',
          params: { projectId: projectId ?? '' },
          search: (prev) => ({ entity: (prev as { entity?: string }).entity, sheet }),
        }),
    )

  return (
    <>
      {(canCreate || (editable && projectId) || diary || costs || addVendor || newPo) && (
        <CommandGroup heading="Projects">
          {canCreate && (
            <CommandItem
              value="project:new"
              keywords={['New project', 'add project estate development site construction']}
              onSelect={go(
                () => void router.navigate({ to: '/projects', search: { sheet: 'new' } }),
              )}
            >
              <FolderPlusIcon aria-hidden />
              New project
            </CommandItem>
          )}
          {addEntry && (
            <CommandItem
              value="diary:new"
              keywords={['Add diary entry', 'site diary log workers delay photos new entry']}
              onSelect={go(
                () =>
                  void router.navigate({
                    to: '/diary/new',
                    search: (prev) => ({ ...prev, project: projectId ?? prev.project }),
                  }),
              )}
            >
              <NotebookPenIcon aria-hidden />
              Add diary entry
            </CommandItem>
          )}
          {diary && (
            <CommandItem
              value="diary:issues"
              keywords={['Open issues', 'site issues safety quality resolve']}
              onSelect={go(
                () =>
                  void (projectId
                    ? router.navigate({
                        to: '/projects/$projectId',
                        params: { projectId },
                        search: (prev) => ({
                          entity: (prev as { entity?: string }).entity,
                          tab: 'issues',
                        }),
                      })
                    : router.navigate({ to: '/diary', search: { filter: 'issues' } })),
              )}
            >
              <TriangleAlertIcon aria-hidden />
              Open issues
            </CommandItem>
          )}
          {startOn && (
            <CommandItem
              value="project:start-on-parcel"
              keywords={['Start a project on this parcel', 'new project estate development land']}
              onSelect={go(() =>
                // Opened over the parcel's page, so Cancel goes back to it.
                overlay.opened(
                  router.navigate({
                    to: '/projects',
                    search: (prev) => ({
                      entity: (prev as { entity?: string }).entity,
                      sheet: 'new',
                      parcel: startOn.id,
                    }),
                  }),
                ),
              )}
            >
              <MapPinIcon aria-hidden />
              Start a project on this parcel
            </CommandItem>
          )}
          {addItem && (
            <CommandItem
              value="project:boq-item"
              keywords={['Add BoQ item', 'bill of quantities line quantity rate budget']}
              onSelect={go(
                () =>
                  void router.navigate({
                    to: '/projects/$projectId',
                    params: { projectId: projectId ?? '' },
                    search: (prev) => ({
                      entity: (prev as { entity?: string }).entity,
                      tab: 'boq',
                      item: 'new',
                    }),
                  }),
              )}
            >
              <TableIcon aria-hidden />
              Add BoQ item
            </CommandItem>
          )}
          {importBoq && (
            <CommandItem
              value="project:import-boq"
              keywords={[
                'Import BoQ',
                page?.name ?? '',
                'excel spreadsheet bill of quantities upload xlsx csv qs',
              ]}
              onSelect={go(
                () =>
                  void router.navigate({
                    to: '/projects/$projectId/import-boq',
                    params: { projectId: projectId ?? '' },
                  }),
              )}
            >
              <FileSpreadsheetIcon aria-hidden />
              {/* Names the project, so it can't be mistaken for another (UI review 13). */}
              Import BoQ · {page?.name}
            </CommandItem>
          )}
          {costs && (
            <CommandItem
              value="rates:quote"
              keywords={['Add quote', 'material rate price supplier cement rebar']}
              onSelect={go(
                () => void router.navigate({ to: '/material-rates', search: { sheet: 'quote' } }),
              )}
            >
              <PackagePlusIcon aria-hidden />
              Add quote
            </CommandItem>
          )}
          {addVendor && (
            <CommandItem
              value="vendor:new"
              keywords={['Add vendor', 'new supplier contractor subcontractor coren']}
              onSelect={go(
                () =>
                  void router.navigate({
                    to: '/vendors/{-$vendorId}',
                    params: { vendorId: undefined },
                    search: { sheet: 'new' },
                  }),
              )}
            >
              <UserPlusIcon aria-hidden />
              Add vendor
            </CommandItem>
          )}
          <ProcurementCommands
            newPo={newPo}
            requestOn={requestHere ? projectId : undefined}
            projectId={projectId}
            close={close}
          />
          {editable && projectId && (
            <>
              <CommandItem
                value="project:progress"
                keywords={['Update progress', 'phase percent complete milestone done']}
                onSelect={onPage('progress')}
              >
                <TrendingUpIcon aria-hidden />
                Update progress
              </CommandItem>
              <CommandItem
                value="project:milestone"
                keywords={['Add milestone', 'plan date phase']}
                onSelect={onPage('milestone')}
              >
                <FlagIcon aria-hidden />
                Add milestone
              </CommandItem>
            </>
          )}
        </CommandGroup>
      )}
      {(projects.length > 0 || searching) && (
        <CommandGroup heading="Projects found">
          {searching && (
            <CommandItem
              value="project:searching"
              keywords={[search.trim()]}
              disabled
              className="text-muted-foreground"
            >
              <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
              Searching projects…
            </CommandItem>
          )}
          {projects.map((p) => (
            <CommandItem
              key={p.id}
              value={`project:${p.id}`}
              className={searching ? 'opacity-60' : undefined}
              keywords={[p.name, search.trim()]}
              onSelect={go(
                () =>
                  void router.navigate({ to: '/projects/$projectId', params: { projectId: p.id } }),
              )}
            >
              <Building2Icon aria-hidden />
              <span className="truncate">{p.name}</span>
              <CommandHint>{PROJECT_STATUS_LABELS[p.status]}</CommandHint>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
      <VendorCommands search={search} close={close} />
      <PoCommands search={search} close={close} />
    </>
  )
}
