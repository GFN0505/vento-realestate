import type { ProjectDetail } from '@vento/shared'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import { useRef } from 'react'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { PROCUREMENT_COPY } from './procurement-words'
import { RequestNewForm } from './request-new-sheet'
import { RequestDetail } from './request-sheet'

type Props = {
  project: ProjectDetail
  /** `new` for Request materials, a request's id for its sheet; undefined closes. */
  request: string | undefined
  canRequest: boolean
  onOpen: (id: string) => void
  onClose: () => void
}

/**
 * The Purchases tab's sheet (`?request=`): Request materials, or a request with **Raise PO** and
 * ⋯ **Cancel request**. One sheet, so sending a request turns it into the request's own view.
 * Back closes it; a request with items typed asks before it goes.
 */
export function RequestSheets({ project, request, canRequest, onOpen, onClose }: Props) {
  const last = useRef(request)
  if (request) last.current = request
  const shown = request ?? last.current
  const open = request !== undefined && (request !== 'new' || canRequest)
  const adding = shown === 'new'
  const height = useVisualViewportHeight(open)
  const guard: Guard = useRef(null)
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
        title={adding ? PROCUREMENT_COPY.requestMaterials : 'Material request'}
        description={project.name}
      >
        {adding ? (
          <RequestNewForm
            key="new"
            project={project}
            guard={guard}
            onOpen={onOpen}
            onClose={onClose}
          />
        ) : shown ? (
          <RequestDetail key={shown} projectId={project.id} requestId={shown} onClose={onClose} />
        ) : null}
      </SheetFrame>
    </Sheet>
  )
}
