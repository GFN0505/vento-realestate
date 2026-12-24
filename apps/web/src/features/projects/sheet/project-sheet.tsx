import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Building2Icon } from 'lucide-react'
import { useRef, useState } from 'react'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { PROJECTS_COPY } from '../project-words'
import { EditableProject } from './editable-project'
import type { ProjectSheetProps } from './project-sheet-lazy'

/**
 * New project (two steps: details, then phases) and Edit project (one step), in a side sheet
 * (stepped-sheet pattern), full screen on phones. Opened from the address, so Back closes it.
 * Closing with changes asks first; a refusal keeps every field.
 */
export function ProjectSheet({ open, project, parcel, onClose, onSaved }: ProjectSheetProps) {
  const height = useVisualViewportHeight(open)
  const guard: Guard = useRef(null)
  const [step, setStep] = useState<1 | 2>(1)
  // A fresh form for every opening; the last project stays on screen while the sheet slides out.
  const [opening, setOpening] = useState({ open: false, count: 0, project })
  if (open !== opening.open) {
    setOpening({
      open,
      count: opening.count + (open ? 1 : 0),
      project: open ? project : opening.project,
    })
    if (open) setStep(1)
  }
  const shown = opening.project
  const readOnly = shown && (shown.readOnly !== null || !shown.can.edit)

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
        lead={
          <span
            aria-hidden
            className="tile-gradient mb-2 flex size-11 items-center justify-center rounded-xl text-tile-icon"
          >
            <Building2Icon className="size-5" strokeWidth={1.8} />
          </span>
        }
        title={shown ? PROJECTS_COPY.editProject : PROJECTS_COPY.newProject}
        description={
          shown
            ? shown.name
            : step === 1
              ? 'Step 1 of 2 · Details'
              : "Step 2 of 2 · Phases. Remove any that don't apply; dates are suggested from the plan."
        }
      >
        {readOnly ? (
          <>
            <p className="text-muted-foreground text-sm">
              {shown.readOnly
                ? "This project is archived, so it can't be changed."
                : 'Only project managers can edit projects. Ask your organization owner.'}
            </p>
            <SheetFooter>
              <div className="flex justify-end">
                <Button variant="outline" onClick={onClose} className="max-md:h-11 max-md:flex-1">
                  Close
                </Button>
              </div>
            </SheetFooter>
          </>
        ) : (
          <EditableProject
            key={opening.count}
            project={shown}
            parcel={parcel}
            step={step}
            onStep={setStep}
            guard={guard}
            onClose={onClose}
            onSaved={onSaved}
          />
        )}
      </SheetFrame>
    </Sheet>
  )
}
