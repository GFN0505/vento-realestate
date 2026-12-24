import { ORPCError } from '@orpc/client'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { MATERIAL_GROUP_LABELS } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ArchiveIcon, ArchiveRestoreIcon, EllipsisIcon, PencilIcon, PlusIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import { archiveMaterial, restoreMaterial } from './material-changes'
import { MaterialEdit } from './material-edit'
import { MaterialEffect } from './material-effect'
import { RateHistory } from './rate-history'
import { materialQuery } from './rates-queries'
import type { MaterialSheetProps } from './rates-sheets-lazy'
import { boqAverage, naira, perUnit, sourceLine } from './rates-words'
import { Sparkline } from './sparkline'
import { VsBoq } from './vs-boq'

/**
 * A material (board MaterialRates: price history and effect on projects; side-sheet archetype):
 * its latest price against the BoQ, the 6-month line, the history and each project's exposure.
 * **Add quote** is the footer's one primary action; ⋯ holds Edit material and Archive or Restore.
 */
export function MaterialSheet({ materialId, onClose, onAddQuote }: MaterialSheetProps) {
  const queryClient = useQueryClient()
  const open = materialId !== undefined
  const last = useRef(materialId)
  if (materialId) last.current = materialId
  const id = materialId ?? last.current ?? ''
  const height = useVisualViewportHeight(open)
  const [editing, setEditing] = useState(false)
  const query = useQuery({ ...materialQuery(id), enabled: id !== '' })
  const m = query.data
  const gone = query.error instanceof ORPCError && query.error.code === 'NOT_FOUND'
  const archived = m?.archivedAt != null
  const hasMenu = m && (m.can.edit || m.can.archive)

  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetFrame
        height={height}
        title={m?.name ?? 'Material'}
        description={m ? `${perUnit(m.unit)} · ${MATERIAL_GROUP_LABELS[m.group]}` : undefined}
        footer={
          m && !archived && onAddQuote ? (
            <Button onClick={() => onAddQuote(m.id)} className="self-end max-md:h-11 max-md:w-full">
              <PlusIcon aria-hidden />
              Add quote
            </Button>
          ) : undefined
        }
      >
        {gone ? (
          <p role="alert" className="text-sm text-muted-foreground">
            This material isn't in your rates library.
          </p>
        ) : query.isError && !m ? (
          <div
            role="alert"
            className="flex flex-col items-start gap-3 text-sm text-muted-foreground"
          >
            This material couldn't load. Check your connection and try again.
            <Button
              variant="outline"
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
              className="max-md:h-11"
            >
              Try again
            </Button>
          </div>
        ) : !m ? (
          <div aria-hidden className="flex flex-col gap-3">
            <Skeleton className="h-7 w-32" />
            <Skeleton className="h-3.5 w-48" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-1">
                {archived && (
                  <StatusBadge tone="slate" className="w-fit">
                    Archived
                  </StatusBadge>
                )}
                <p className="font-heading font-semibold text-2xl tabular-nums">
                  {m.latest ? naira(m.latest.rate) : '—'}
                  <span className="font-normal font-sans text-sm text-muted-foreground">
                    {' '}
                    {perUnit(m.unit)}
                  </span>
                </p>
                <p className="text-sm text-muted-foreground">{sourceLine(m.latest)}</p>
                <p className="text-sm tabular-nums">
                  {m.boqRate ? <>BoQ rate {boqAverage(m.boqRate)} · </> : 'No BoQ items linked · '}
                  <VsBoq percent={m.vsBoqPercent} />
                </p>
              </div>
              {hasMenu && (
                <DropdownMenu>
                  <DropdownMenuTrigger aria-label="More actions" className={menuTrigger}>
                    <EllipsisIcon aria-hidden className="size-4" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-48">
                    {m.can.edit && !archived && (
                      <DropdownMenuItem
                        onSelect={() => setEditing(true)}
                        className="max-md:min-h-11"
                      >
                        <PencilIcon aria-hidden />
                        Edit material
                      </DropdownMenuItem>
                    )}
                    {m.can.archive && (
                      <DropdownMenuItem
                        onSelect={() =>
                          void (archived
                            ? restoreMaterial(queryClient, m.id)
                            : archiveMaterial(queryClient, m.id))
                        }
                        className="max-md:min-h-11"
                      >
                        {archived ? (
                          <ArchiveRestoreIcon aria-hidden />
                        ) : (
                          <ArchiveIcon aria-hidden />
                        )}
                        {archived ? 'Restore material' : 'Archive material'}
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
            {editing && (
              <MaterialEdit key={m.version} material={m} onDone={() => setEditing(false)} />
            )}
            <div className="flex flex-col gap-1">
              <span className="font-semibold text-muted-foreground text-xs">Last 6 months</span>
              <Sparkline history={m.history} boqRate={m.boqRate} large />
            </div>
            <RateHistory materialId={m.id} canChange={m.can.edit} />
            <MaterialEffect effect={m.effect} />
          </>
        )}
      </SheetFrame>
    </Sheet>
  )
}
