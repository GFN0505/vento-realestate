import { useQueryClient } from '@tanstack/react-query'
import type { NextStatus, ProjectDetail } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { todayInLagos } from '@vento/ui/lib/format'
import { useMediaQuery } from '@vento/ui/lib/use-media-query'
import { useState } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { LazyPurchasesTab, preloadPurchasesTab } from '@/features/procurement/purchases-tab-lazy'
import { LazyProjectUnitsTab, preloadUnitsTab } from '@/features/sales/project-units-tab-lazy'
import { canViewModule } from '@/features/shell/nav'
import { canAddDiary, canViewDiary } from '@/features/site-diary/feed/diary-access'
import { can } from '@/lib/permissions'
import { LazyCostsTab, preloadCostsTab } from '../costs/costs-tabs-lazy'
import { preloadProjectSheet } from '../sheet/project-sheet-lazy'
import { preloadDetailSheets } from './detail-sheets-lazy'
import { MilestoneList } from './milestone-list'
import { ParcelsCard } from './parcels-card'
import { PhoneAction } from './phone-action'
import { PlanGantt } from './plan-gantt'
import { primaryAction, projectAbilities } from './project-abilities'
import { ProjectActivity } from './project-activity'
import { ProjectBanners } from './project-banners'
import { archiveProject, moveStatus, restoreProject, unlinkParcel } from './project-changes'
import { ProjectHeader } from './project-header'
import type { ProjectSearch, ProjectTab } from './project-search'
import { ProjectTabs } from './project-tabs'
import { LazySiteTabs, preloadSiteTabs } from './site-tabs-lazy'
import type { ProjectAddress } from './use-project-address'
import { WeightsNote } from './weights-note'

const WIDE = '(min-width: 1024px)'

type Props = { project: ProjectDetail; search: ProjectSearch; address: ProjectAddress }

export function LoadedProject({ project, search, address }: Props) {
  const queryClient = useQueryClient()
  const access = useEffectiveAccess()
  const wide = useMediaQuery(WIDE)
  const abilities = projectAbilities(project)
  const primary = primaryAction(project, abilities)
  const canViewLand = canViewModule(access, 'land')
  const [restoring, setRestoring] = useState(false)
  const [confirming, setConfirming] = useState<NextStatus | null>(null)
  const today = todayInLagos()
  const diary = canViewDiary(access)
  const canAdd = diary && canAddDiary(access) && project.readOnly === null
  // BoQ and budget: the server sends `costs` only where the organization has them.
  const costs = project.costs !== null
  const canAddItem =
    costs && project.readOnly === null && can(access.permissions, 'projects', 'create')
  // Purchases (slice 4): purchasing needs BoQ and budget; requests and drafts need create.
  const purchasing = costs && access.features.has('projects.procurement')
  const canRequest = canAddItem && purchasing
  // Sales slice 1: the project's units, with Sales available and viewable.
  const units = canViewModule(access, 'sales')
  const tabs: ProjectTab[] = [
    'plan',
    ...(diary ? (['diary', 'issues'] as const) : []),
    ...(costs ? (['boq', 'budget'] as const) : []),
    ...(purchasing ? (['purchases'] as const) : []),
    ...(units ? (['units'] as const) : []),
    ...(wide ? [] : (['activity'] as const)),
  ]
  const tab: ProjectTab = search.tab && tabs.includes(search.tab) ? search.tab : 'plan'
  const site = tab === 'diary' || tab === 'issues' ? tab : null
  const money = tab === 'boq' || tab === 'budget' ? tab : null
  const unfinished = project.phases.filter((p) => p.percentComplete < 100).length

  const onStatus = (next: NextStatus) =>
    next.needsConfirm ? setConfirming(next) : void moveStatus(queryClient, project, next.status)
  const onPrimary = () =>
    primary?.kind === 'status' ? onStatus(primary.next) : address.openSheet('progress')

  const activity = (
    <ProjectActivity
      projectId={project.id}
      page={search.page ?? 1}
      onPage={address.activityPage}
      landingId={wide ? 'project-activity-heading' : 'project-tab-activity'}
    />
  )

  return (
    <>
      {project.readOnly && (
        <p
          role="status"
          className="rounded-[10px] border bg-muted/50 px-4 py-3 text-[13px] text-muted-foreground"
        >
          {project.readOnly === 'archived'
            ? 'This project is archived. It can be read, not changed.'
            : "This project's company is archived. It can be read, not changed."}
        </p>
      )}
      <ProjectHeader
        project={project}
        compactFacts={site !== null}
        purchasing={purchasing}
        abilities={abilities}
        primary={primary}
        onPrimary={onPrimary}
        onRestore={() => {
          setRestoring(true)
          void restoreProject(queryClient, project.id).finally(() => setRestoring(false))
        }}
        restoring={restoring}
        onIntent={preloadDetailSheets}
        menu={{
          edit: abilities.edit
            ? () => {
                preloadProjectSheet()
                address.openSheet('edit')
              }
            : null,
          phases: abilities.edit ? () => address.openSheet('phases') : null,
          milestone: abilities.edit ? () => address.openSheet('milestone') : null,
          statuses: project.nextStatuses.filter(
            (s) => primary?.kind !== 'status' || s.status !== primary.next.status,
          ),
          onStatus: abilities.changeStatus ? onStatus : null,
          archive: abilities.archive ? () => void archiveProject(queryClient, project.id) : null,
          diary: canAdd ? project.id : null,
          request: canRequest
            ? () => {
                preloadPurchasesTab()
                address.openRequest('new')
              }
            : null,
          raisePo: canRequest ? project.id : null,
        }}
      />
      <ProjectBanners project={project} canViewLand={canViewLand} />
      <ProjectTabs
        tabs={tabs}
        current={tab}
        onTab={address.tab}
        onIntent={(t) =>
          t === 'boq' || t === 'budget'
            ? preloadCostsTab(t)
            : t === 'purchases'
              ? preloadPurchasesTab()
              : t === 'units'
                ? preloadUnitsTab()
                : preloadSiteTabs()
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,20rem)]">
        {site && (
          <div className="min-w-0">
            <LazySiteTabs
              tab={site}
              project={project}
              search={search}
              address={address}
              canAdd={canAdd}
            />
          </div>
        )}
        {money && (
          <div className="min-w-0">
            <LazyCostsTab
              tab={money}
              project={project}
              search={search}
              address={address}
              canAdd={canAddItem}
              canEdit={abilities.edit}
            />
          </div>
        )}
        {tab === 'purchases' && (
          <div className="min-w-0">
            <LazyPurchasesTab
              project={project}
              search={search}
              address={address}
              canRequest={canRequest}
            />
          </div>
        )}
        {tab === 'units' && (
          <div className="min-w-0">
            <LazyProjectUnitsTab project={project} search={search} address={address} />
          </div>
        )}
        {tab === 'plan' && (
          <div className="flex min-w-0 flex-col gap-4">
            <section
              aria-label="Plan & milestones"
              className="flex flex-col gap-5 rounded-[10px] border bg-card p-4 sm:px-5 sm:py-5"
            >
              <PlanGantt project={project} today={today} />
              <WeightsNote project={project} />
              <MilestoneList
                project={project}
                today={today}
                onOpen={abilities.edit ? (id) => address.openSheet('milestone', id) : null}
                onIntent={preloadDetailSheets}
              />
            </section>
            <ParcelsCard
              project={project}
              canViewLand={canViewLand}
              onLink={abilities.linkParcels ? () => address.openSheet('parcel') : null}
              onUnlink={
                abilities.linkParcels
                  ? (id) => void unlinkParcel(queryClient, project.id, id)
                  : null
              }
              onIntent={preloadDetailSheets}
            />
          </div>
        )}
        {(wide || tab === 'activity') && (
          <aside
            aria-label="Activity"
            // Desktop: stays in view beside a long feed or plan. No inner scroll: a scrolling
            // region would need its own tab stop, and the page's scroll reaches its end anyway.
            className="flex flex-col gap-3 rounded-[10px] border bg-card p-4 sm:px-5 lg:sticky lg:top-[calc(var(--topbar-height)+1.5rem)]"
          >
            {wide && (
              // Focusable from script only: an Ask link lands here (`useActivityLanding`).
              <h2
                id="project-activity-heading"
                tabIndex={-1}
                className="scroll-mt-[calc(var(--topbar-height)+1rem)] w-fit rounded-sm outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring font-heading font-semibold text-[15px]"
              >
                Activity
              </h2>
            )}
            {activity}
          </aside>
        )}
      </div>
      <PhoneAction
        tab={tab}
        projectId={project.id}
        primary={primary}
        onPrimary={onPrimary}
        onIntent={preloadDetailSheets}
        addEntry={canAdd}
        addItem={canAddItem ? () => address.openItem('new') : null}
        importTo={canAddItem && access.features.has('platform.import') ? project.id : null}
        request={canRequest ? () => address.openRequest('new') : null}
        addUnits={
          units && project.readOnly === null && can(access.permissions, 'sales', 'create')
            ? address.openAddUnits
            : null
        }
      />
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={`${unfinished} ${unfinished === 1 ? "phase isn't" : "phases aren't"} at 100%. Mark completed anyway?`}
        confirmLabel="Mark completed"
        onConfirm={() => {
          if (confirming) void moveStatus(queryClient, project, confirming.status)
          setConfirming(null)
        }}
      >
        The project moves to Completed. You can move it back to construction later.
      </ConfirmDialog>
    </>
  )
}
