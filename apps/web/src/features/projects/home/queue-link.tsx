import { Link } from '@tanstack/react-router'
import type { QueueLinkProps } from '@/features/shell/home-queue'
import type { QueueLink } from './projects-home-words'

/** A Projects queue row's one action: the project (on Update progress) or the parcel. */
export function QueueRowLink({ link, ...props }: QueueLinkProps & { link: QueueLink }) {
  if (link.kind === 'parcel') {
    return (
      <Link
        to="/land/$parcelId"
        params={{ parcelId: link.parcelId }}
        search={{ tab: 'encumbrances' }}
        preload="intent"
        {...props}
      />
    )
  }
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
