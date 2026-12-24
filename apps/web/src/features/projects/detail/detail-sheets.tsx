import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import { useRef } from 'react'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import type { DetailSheetsProps } from './detail-sheets-lazy'
import { LinkParcelForm } from './link-parcel-form'
import { MilestoneForm } from './milestone-form'
import { PhasesForm } from './phases-form'
import { ProgressForm } from './progress-sheet'

const TITLES = {
  progress: 'Update progress',
  milestone: 'Milestone',
  phases: 'Edit phases',
  parcel: 'Link parcel',
} as const

/** The project page's sheets, one at a time, from the address (Back closes them). */
export function DetailSheets({ project, sheet, milestoneId, onClose }: DetailSheetsProps) {
  const open = sheet !== undefined
  const height = useVisualViewportHeight(open)
  const guard: Guard = useRef(null)
  const milestone = milestoneId
    ? (project.milestones.find((m) => m.id === milestoneId) ?? null)
    : null
  const title =
    sheet === 'milestone'
      ? milestone
        ? milestone.name
        : 'Add milestone'
      : sheet
        ? TITLES[sheet]
        : ''
  const description =
    sheet === 'progress'
      ? `${project.name} · each change is added to the project's history`
      : project.name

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
        title={title}
        description={description}
        className={sheet === 'progress' ? 'sm:w-[min(100vw,640px)]' : undefined}
        onOpenAutoFocus={
          sheet === 'progress'
            ? (event) => {
                // Start at the title, so a screen reader hears what the sheet is and a stray
                // tap or Space doesn't move a phase.
                event.preventDefault()
                const sheetEl = event.currentTarget as HTMLElement | null
                sheetEl?.querySelector<HTMLElement>('[data-slot="sheet-title"]')?.focus()
              }
            : undefined
        }
      >
        {sheet === 'progress' && <ProgressForm project={project} guard={guard} onClose={onClose} />}
        {sheet === 'milestone' && (
          <MilestoneForm
            key={milestoneId ?? 'new'}
            project={project}
            milestone={milestone}
            guard={guard}
            onClose={onClose}
          />
        )}
        {sheet === 'phases' && <PhasesForm project={project} guard={guard} onClose={onClose} />}
        {sheet === 'parcel' && <LinkParcelForm project={project} onClose={onClose} />}
      </SheetFrame>
    </Sheet>
  )
}
