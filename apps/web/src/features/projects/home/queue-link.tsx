import { Link } from '@tanstack/react-router'
import type { QueueLinkProps } from '@/features/shell/home-queue'
import type { QueueLink } from './projects-home-words'

/**
 * A Projects queue row's one action: the project (on Update progress), the parcel, a new diary
 * entry on the project, or the issue's sheet on the project's Issues tab.
 */
export function QueueRowLink({ link, ...props }: QueueLinkProps & { link: QueueLink }) {
  switch (link.kind) {
    case 'parcel':
      return (
        <Link
          to="/land/$parcelId"
          params={{ parcelId: link.parcelId }}
          search={{ tab: 'encumbrances' }}
          preload="intent"
          {...props}
        />
      )
    case 'new_entry':
      return (
        <Link
          to="/diary/new"
          search={(prev) => ({ ...prev, project: link.projectId })}
          {...props}
        />
      )
    case 'issue':
      return (
        <Link
          to="/projects/$projectId"
          params={{ projectId: link.projectId }}
          search={{ tab: 'issues', issue: link.issueId }}
          preload="intent"
          {...props}
        />
      )
    default:
      return (
        <Link
          to="/projects/$projectId"
          params={{ projectId: link.projectId }}
          search={link.progress ? { sheet: 'progress' } : {}}
          preload="intent"
          {...props}
        />
      )
  }
}
