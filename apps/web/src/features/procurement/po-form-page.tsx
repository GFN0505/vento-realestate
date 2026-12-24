import { useQueries, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { BoqItemRow, PoDetail } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ArrowLeftIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { boqItemQuery } from '@/features/projects/costs/costs-queries'
import { useCurrentProject } from '@/features/projects/filter/use-current-project'
import { projectQuery } from '@/features/projects/projects-queries'
import { usePageTitle } from '@/features/shell/use-page-title'
import { vendorQuery } from '@/features/vendors/vendors-queries'
import { can } from '@/lib/permissions'
import { PoForm } from './po-form'
import { poRoute } from './po-route'
import type { PoVendor } from './po-values'
import { PosListBackLink } from './pos-list-back-link'
import { requestQuery } from './procurement-queries'
import { PROCUREMENT_COPY } from './procurement-words'

const back =
  'inline-flex w-fit max-w-full items-center gap-1 truncate rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11'

/**
 * New purchase order (`/purchase-orders/new`) and a draft's Edit (`?edit=1`), board POCreate.
 * Everything the form starts from is read side by side: the project (phases, areas), the request
 * and its BoQ items, and the vendor. The form opens once they're in, so nothing jumps.
 */
export function PoFormPage({ po, onReload }: { po?: PoDetail; onReload?: () => Promise<unknown> }) {
  const id = useId()
  const search = poRoute.useSearch()
  const current = useCurrentProject()
  const access = useEffectiveAccess()
  const requestId = po ? undefined : search.request
  const request = useQuery({ ...requestQuery(requestId ?? ''), enabled: requestId !== undefined })
  // A PO raised from a request is on the request's project, whatever the filter says.
  // With only one project possible (a member limited to it, or one in view), it's that one.
  const only =
    current.status === 'success' && current.options.length === 1
      ? current.options[0]?.id
      : undefined
  const projectId =
    po?.project.id ??
    (requestId ? request.data?.project.id : undefined) ??
    current.project?.id ??
    (requestId ? undefined : only)
  const vendorId = po?.vendor.id ?? search.vendor
  const [round, setRound] = useState(0)
  usePageTitle(po ? `Edit ${po.reference}` : PROCUREMENT_COPY.newPo, { module: 'projects' })

  const project = useQuery({ ...projectQuery(projectId ?? ''), enabled: projectId !== undefined })
  const vendor = useQuery({ ...vendorQuery(vendorId ?? ''), enabled: vendorId !== undefined })
  const itemIds = [
    ...new Set((request.data?.lines ?? []).flatMap((l) => (l.boqItemId ? [l.boqItemId] : []))),
  ]
  const items = useQueries({
    queries: itemIds.map((itemId) => boqItemQuery(itemId)),
    combine: (results) => ({
      map: new Map(
        results.flatMap((r): [string, BoqItemRow][] => (r.data ? [[r.data.id, r.data]] : [])),
      ),
      pending: results.some((r) => r.isPending),
      error: results.some((r) => r.isError),
      retry: () => {
        for (const r of results) if (r.isError) void r.refetch()
      },
    }),
  })

  const parts = [project, ...(requestId ? [request] : []), ...(vendorId ? [vendor] : [])]
  const failed = parts.some((q) => q.isError) || items.error
  const loading = parts.some((q) => q.isPending) || items.pending
  const title = po
    ? `Edit ${po.reference}`
    : request.data
      ? `New purchase order from ${request.data.reference}`
      : PROCUREMENT_COPY.newPo

  const backLink = po ? (
    <Link to="/purchase-orders/$poId" params={{ poId: po.id }} className={back}>
      <ArrowLeftIcon aria-hidden className="size-4" />
      {po.reference}
    </Link>
  ) : projectId && search.from !== 'list' ? (
    <Link
      to="/projects/$projectId"
      params={{ projectId }}
      search={{ tab: 'purchases' }}
      preload="intent"
      className={back}
    >
      <ArrowLeftIcon aria-hidden className="size-4" />
      {request.data ? request.data.reference : 'Purchases'}
    </Link>
  ) : (
    // Opened from the list (or with no project yet): back to the list as it was left.
    <PosListBackLink className={back} />
  )

  let body: React.ReactNode
  if (!can(access.permissions, 'projects', 'create')) {
    body = (
      <Note>
        Only people who can add to Projects draft purchase orders. Ask your organization owner.
      </Note>
    )
  } else if (!po && !projectId && !(requestId && request.isPending)) {
    body =
      current.status === 'pending' ? (
        <FormSkeleton />
      ) : (
        <div className="flex max-w-md flex-col gap-2 rounded-[10px] border bg-card p-4 sm:p-5">
          <label htmlFor={`${id}-project`} className="font-semibold text-sm">
            Which project is it for?
          </label>
          <NativeSelect
            id={`${id}-project`}
            value=""
            onChange={(e) => e.target.value && current.select(e.target.value)}
          >
            <option value="">Choose a project</option>
            {current.options.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </NativeSelect>
          <p className="text-muted-foreground text-xs">
            Its phases and BoQ price the lines, and it decides the company the PO is from.
          </p>
        </div>
      )
  } else if (failed) {
    body = (
      <Note>
        The order's details couldn't load. Check your connection and try again.
        <Button
          variant="outline"
          onClick={() => {
            for (const q of parts) if (q.isError) void q.refetch()
            items.retry()
          }}
          className="mt-3 max-md:h-11"
        >
          Try again
        </Button>
      </Note>
    )
  } else if (loading || !project.data || (requestId && !request.data)) {
    body = <FormSkeleton />
  } else if (project.data.readOnly) {
    body = <Note>This project is archived, so it can't take new purchase orders.</Note>
  } else {
    const v = vendor.data
    const picked: PoVendor | null = v
      ? {
          id: v.id,
          name: v.name,
          vatRegistered: v.vatRegistered,
          hasTin: v.tin !== null,
          registration: v.registration,
        }
      : null
    body = (
      <PoForm
        key={`${project.data.id}:${request.data?.id ?? ''}:${v?.id ?? ''}:${round}`}
        project={project.data}
        po={po}
        request={request.data ?? null}
        pickedLines={search.lines?.split(',') ?? null}
        items={items.map}
        vendor={picked}
        onReload={
          onReload &&
          (() => {
            void onReload().then(() => setRound((r) => r + 1))
          })
        }
      />
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-28 md:pb-0">
      {backLink}
      <header className="flex flex-col gap-1">
        <h1
          tabIndex={-1}
          className="font-heading font-semibold text-[22px] leading-tight tracking-[-0.02em] outline-hidden sm:text-2xl"
        >
          {title}
        </h1>
        {project.data && (
          <p className="text-[13px] text-muted-foreground">
            {project.data.name} · {project.data.entity.name}
          </p>
        )}
      </header>
      {body}
    </div>
  )
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <div
      role="status"
      className="flex flex-col items-start rounded-[10px] border bg-card p-5 text-sm text-muted-foreground"
    >
      {children}
    </div>
  )
}

function FormSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-4">
      <Skeleton className="h-6 w-full" />
      <Skeleton className="h-40 rounded-[10px]" />
      <Skeleton className="h-56 rounded-[10px]" />
    </div>
  )
}
