import type { ProjectDetail } from '@vento/shared'
import { AddEntryLink } from '@/features/site-diary/feed/add-entry-link'
import { DiaryFeed } from '@/features/site-diary/feed/diary-feed'
import { LazyEntrySheet } from '@/features/site-diary/feed/entry-sheet-lazy'
import { LazyIssueSheet } from '@/features/site-diary/issues/issue-sheet-lazy'
import { IssuesList } from '@/features/site-diary/issues/issues-list'
import type { ProjectSearch } from './project-search'
import type { ProjectAddress } from './use-project-address'

/*
 * A project's Site diary and Issues tabs (slice 2), in their own chunk: the project page loads
 * this only when one of them is opened, so the plan stays as light as it was.
 */

export type SiteTabProps = {
  tab: 'diary' | 'issues'
  project: ProjectDetail
  search: ProjectSearch
  address: ProjectAddress
  /** projects.create, and the project writable. */
  canAdd: boolean
}

export function SiteTabs({ tab, project, search, address, canAdd }: SiteTabProps) {
  const canResolve = project.readOnly === null && project.can.edit
  const entrySheet = (
    <LazyEntrySheet
      entryId={search.entry}
      onClose={address.closeEntry}
      showProject={false}
      canResolve={canResolve}
    />
  )
  if (tab === 'issues') {
    return (
      <>
        <IssuesList
          projectId={project.id}
          status={search.status ?? 'open'}
          type={search.type}
          page={search.listPage ?? 1}
          onFilter={(patch) =>
            address.listFilter({
              status:
                patch.status === undefined
                  ? search.status
                  : patch.status === 'open'
                    ? undefined
                    : patch.status,
              type: patch.type === undefined ? search.type : (patch.type ?? undefined),
            })
          }
          onPage={address.listPage}
          onOpen={address.openIssue}
        />
        <LazyIssueSheet
          issueId={search.issue}
          onClose={address.closeIssue}
          onOpenEntry={address.openEntry}
          canResolve={canResolve}
        />
        {entrySheet}
      </>
    )
  }
  return (
    <section aria-label="Site diary" className="flex flex-col gap-4">
      {canAdd && (
        <div className="flex justify-end max-md:hidden">
          <AddEntryLink projectId={project.id} variant="outline" />
        </div>
      )}
      <DiaryFeed
        input={{
          projectId: project.id,
          filter: search.filter ?? 'all',
          page: search.listPage ?? 1,
        }}
        onFilter={(filter) => address.listFilter({ filter: filter === 'all' ? undefined : filter })}
        onPage={address.listPage}
        onOpen={address.openEntry}
        add={canAdd ? { projectId: project.id } : null}
        showProject={false}
      />
      {entrySheet}
    </section>
  )
}
