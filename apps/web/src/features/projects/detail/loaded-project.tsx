import { useQueryClient } from '@tanstack/react-query'
import type { NextStatus, ProjectDetail } from '@vento/shared'
import { FlagIcon, TrendingUpIcon } from 'lucide-react'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canViewModule } from '@/features/shell/nav'
import { AddEntryLink } from '@/features/site-diary/feed/add-entry-link'
import { canAddDiary, canViewDiary } from '@/features/site-diary/feed/diary-access'
import { todayInLagos } from '@/lib/format'
import { useMediaQuery } from '@/lib/use-media-query'
import { PROJECTS_COPY } from '../project-words'
import { preloadProjectSheet } from '../sheet/project-sheet-lazy'
import { preloadDetailSheets } from './detail-sheets-lazy'
import { MilestoneList } from './milestone-list'
import { ParcelsCard } from './parcels-card'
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
  const tabs: ProjectTab[] = [
    'plan',
    ...(diary ? (['diary', 'issues'] as const) : []),
    ...(wide ? [] : (['activity'] as const)),
  ]
  const tab: ProjectTab = search.tab && tabs.includes(search.tab) ? search.tab : 'plan'
  const site = tab === 'diary' || tab === 'issues' ? tab : null
  const unfinished = project.phases.filter((p) => p.percentComplete < 100).length

  const onStatus = (next: NextStatus) =>
    next.needsConfirm ? setConfirming(next) : void moveStatus(queryClient, project, next.status)
  const onPrimary = () =>
    primary?.kind === 'status' ? onStatus(primary.next) : address.openSheet('progress')

  const activity = (
    <ProjectActivity projectId={project.id} page={search.page ?? 1} onPage={address.activityPage} />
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
        }}
      />
      <ProjectBanners project={project} canViewLand={canViewLand} />
      <ProjectTabs tabs={tabs} current={tab} onTab={address.tab} onIntent={preloadSiteTabs} />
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
        {tab === 'plan' && (
          <div className="flex min-w-0 flex-col gap-4">
            <section
              aria-label="Plan & milestones"
              className="flex flex-col gap-5 rounded-[10px] border bg-card p-4 sm:px-5 sm:py-5"
            >
              <PlanGantt project={project} today={today} />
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
            {wide && <h2 className="font-heading font-semibold text-[15px]">Activity</h2>}
            {activity}
          </aside>
        )}
      </div>
      {tab === 'diary' && canAdd ? (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 px-4 pb-2 md:hidden">
          <AddEntryLink projectId={project.id} className="h-11 w-full shadow-lg" />
        </div>
      ) : (
        primary &&
        tab !== 'issues' && (
          <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 px-4 pb-2 md:hidden">
            <Button
              onClick={onPrimary}
              onPointerDown={primary.kind === 'progress' ? preloadDetailSheets : undefined}
              className="h-11 w-full shadow-lg"
            >
              {primary.kind === 'progress' ? (
                <TrendingUpIcon aria-hidden />
              ) : (
                <FlagIcon aria-hidden />
              )}
              {primary.kind === 'progress' ? PROJECTS_COPY.updateProgress : primary.next.label}
            </Button>
          </div>
        )
      )}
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
