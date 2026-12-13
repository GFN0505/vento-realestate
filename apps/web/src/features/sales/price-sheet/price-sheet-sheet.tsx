import { useQuery } from '@tanstack/react-query'
import { FileTextIcon } from 'lucide-react'
import { useId } from 'react'
import { NativeSelect } from '@/components/native-select'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { entitiesQuery } from '@/features/entity/use-current-entity'
import { useCurrentProject } from '@/features/projects/filter/use-current-project'
import { SheetFrame } from '@/features/team/sheet-frame'
import { useVisualViewportHeight } from '@/lib/use-visual-viewport'
import { gridQuery } from '../units/units-queries'
import { CombinedSection } from './combined-section'
import { PriceSheetBody } from './price-sheet-body'
import type { PriceSheetSheetProps } from './price-sheet-lazy'
import { priceSheetQuery } from './price-sheet-queries'
import { PRICE_SHEET_COPY, sheetSubtitle } from './price-sheet-words'

/**
 * Availability and price sheet, staff side (pattern: side sheet; SCREENS row 151; `?sheet=
 * price-sheet` on Units): the branded sheet as buyers will get it, what was left out of it,
 * **Share** / **Download PDF**, the share link and the company's combined sheet.
 */
export function PriceSheetSheet({ open, projectId, onClose }: PriceSheetSheetProps) {
  const height = useVisualViewportHeight(open)
  const view = useQuery({
    ...priceSheetQuery(projectId ?? ''),
    enabled: open && Boolean(projectId),
  })
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetFrame
        height={height}
        title={PRICE_SHEET_COPY.title}
        description={
          view.data ? (
            sheetSubtitle(view.data)
          ) : projectId ? (
            <Skeleton className="h-4 w-64" />
          ) : (
            PRICE_SHEET_COPY.pickProject
          )
        }
        lead={<FileTextIcon aria-hidden className="mb-1 size-5 text-muted-foreground" />}
        className="sm:w-[min(100vw,560px)]"
      >
        {!projectId ? (
          <ProjectChoice />
        ) : view.isError && !view.data ? (
          <div className="flex flex-col items-start gap-2">
            <p role="alert" className="text-[13px] text-muted-foreground">
              {PRICE_SHEET_COPY.loadFailed}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void view.refetch()}
              className="max-md:h-11"
            >
              Try again
            </Button>
          </div>
        ) : !view.data ? (
          <div aria-hidden className="flex flex-col gap-3">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-[420px] w-full rounded-lg" />
            <Skeleton className="h-11 w-40" />
          </div>
        ) : (
          <>
            <PriceSheetBody view={view.data} />
            <Combined projectId={view.data.project.id} />
          </>
        )}
      </SheetFrame>
    </Sheet>
  )
}

/** Opened with no project picked (⌘K, the list across projects): pick one here. */
function ProjectChoice() {
  const projects = useCurrentProject()
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5 text-[13px]">
      <label htmlFor={id} className="font-semibold text-muted-foreground text-xs">
        {PRICE_SHEET_COPY.project}
      </label>
      <NativeSelect
        id={id}
        value=""
        onChange={(e) => e.target.value && projects.select(e.target.value)}
      >
        <option value="">{PRICE_SHEET_COPY.pickProject}</option>
        {projects.options.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </NativeSelect>
    </div>
  )
}

/** The project's company, matched from the switcher's list (Sales may not read projects). */
function Combined({ projectId }: { projectId: string }) {
  const grid = useQuery(gridQuery(projectId))
  const companies = useQuery(entitiesQuery())
  const name = grid.data?.project.entityName
  const company = companies.data?.items.find((c) => c.name === name)
  return company ? <CombinedSection company={company} /> : null
}
