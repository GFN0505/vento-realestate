import { Link } from '@tanstack/react-router'
import type { QueueLinkProps } from '@/features/shell/home-queue'
import type { QueueLink } from './projects-home-words'

/**
 * A Projects queue row's one action: the project (on Update progress), the parcel, a new diary
 * entry on the project, the issue's sheet on the project's Issues tab, and with purchasing a PO,
 * a new PO from a request (**Raise PO**), a delivery to receive (**Receive goods**) or a vendor.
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
    case 'po':
      return (
        <Link
          to="/purchase-orders/$poId"
          params={{ poId: link.poId }}
          preload="intent"
          {...props}
        />
      )
    case 'receive':
      return <Link to="/goods/new" search={{ po: link.poId }} {...props} />
    case 'raise_po':
      return (
        <Link
          to="/purchase-orders/$poId"
          params={{ poId: 'new' }}
          search={{ project: link.projectId, request: link.requestId }}
          {...props}
        />
      )
    case 'vendor':
      return (
        <Link
          to="/vendors/{-$vendorId}"
          params={{ vendorId: link.vendorId }}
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
