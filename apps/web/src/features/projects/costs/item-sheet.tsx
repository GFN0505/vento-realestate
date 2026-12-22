import { ORPCError } from '@orpc/client'
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import type { BoqListOutput } from '@vento/shared'
import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { SheetFrame } from '@/features/team/sheet-frame'
import { orpc } from '@/lib/orpc'
import { useVisualViewportHeight } from '@/lib/use-visual-viewport'
import { boqItemQuery } from './costs-queries'
import { ItemForm } from './item-form'
import type { ItemSheetProps } from './item-sheet-lazy'

/** The item from any BoQ page already read, so a row opens at once. */
function cachedItem(queryClient: QueryClient, projectId: string, id: string) {
  const pages = queryClient.getQueriesData<BoqListOutput>({
    queryKey: orpc.projects.boq.list.key({ input: { projectId } }),
  })
  for (const [, data] of pages) {
    const item = data?.items.find((i) => i.id === id)
    if (item) return item
  }
  return undefined
}

/**
 * Add / edit BoQ item (pattern: side sheet, `?item=`): the item's phase, words, unit, quantity
 * and rate with the amount worked out live, its material and area; **Save item**, **Save and add
 * another**, and ⋯ **Remove item** with Undo. Back closes it; unsaved changes ask first.
 */
export function ItemSheet({
  project,
  item: itemId,
  defaultPhaseId,
  canEdit,
  pending = [],
  onClose,
}: ItemSheetProps) {
  const queryClient = useQueryClient()
  const open = itemId !== undefined
  const last = useRef(itemId)
  if (itemId) last.current = itemId
  const shown = itemId ?? last.current
  const adding = shown === 'new'
  const height = useVisualViewportHeight(open)
  const guard: Guard = useRef(null)
  const id = shown && !adding ? shown : ''
  // Read by id, so a link to an item on any page or behind any chip opens it (T2); a row the
  // tab already shows opens at once from the cached page.
  const one = useQuery({
    ...boqItemQuery(id),
    enabled: open && id !== '',
    initialData: () => (id ? cachedItem(queryClient, project.id, id) : undefined),
  })
  const item = one.data
  const gone = one.error instanceof ORPCError && one.error.code === 'NOT_FOUND'

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        onClose()
      }}
    >
      <SheetFrame
        height={height}
        title={adding ? 'Add BoQ item' : 'Edit BoQ item'}
        description={project.name}
      >
        {adding ? (
          <ItemForm
            key="new"
            project={project}
            item={null}
            defaultPhaseId={defaultPhaseId}
            canEdit={canEdit}
            guard={guard}
            onClose={onClose}
          />
        ) : item ? (
          <ItemForm
            key={item.id}
            project={project}
            item={item}
            defaultPhaseId={undefined}
            canEdit={canEdit}
            waiting={pending.find((p) => p.itemId === item.id)}
            guard={guard}
            onClose={onClose}
          />
        ) : gone ? (
          <p role="alert" className="text-sm text-muted-foreground">
            This item isn't in the BoQ any more. It may have been removed.
          </p>
        ) : one.isError ? (
          <div
            role="alert"
            className="flex flex-col items-start gap-3 text-sm text-muted-foreground"
          >
            This item couldn't load. Check your connection and try again.
            <Button
              variant="outline"
              onClick={() => void one.refetch()}
              disabled={one.isFetching}
              className="max-md:h-11"
            >
              Try again
            </Button>
          </div>
        ) : (
          <div aria-hidden className="flex flex-col gap-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex flex-col gap-2">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="h-10 w-full" />
              </div>
            ))}
          </div>
        )}
      </SheetFrame>
    </Sheet>
  )
}
