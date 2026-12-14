import { useQuery } from '@tanstack/react-query'
import { useSearch } from '@tanstack/react-router'
import { SendIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useMe } from '@/features/preview/use-effective-permissions'
import { projectOptionsQuery } from '@/features/projects/projects-queries'
import { SheetFrame } from '@/features/team/sheet-frame'
import { focusOnOpen } from '@/features/vendors/open-focus'
import { uuidParam } from '@/lib/search-params'
import { useVisualViewportHeight } from '@/lib/use-visual-viewport'
import { SendForm } from './send-form'
import { SendResult } from './send-result'
import type { SendSheetProps } from './send-sheet-lazy'
import { blankSend, rememberedSend, startProject } from './send-values'

/**
 * Send application form (pattern: side sheet, full screen on phones; SCREENS row 153): the form,
 * then the link with **Share**, **Copy link** and **Print form**. Opened from Buyers, the
 * Applications list, a unit's ⋯ or ⌘K; **Send again** on a row opens it on the new link.
 */
export function SendSheet({ open, start, result, onResult, onClose }: SendSheetProps) {
  const height = useVisualViewportHeight(open)
  const guard: Guard = useRef(null)
  // While it slides out, the sheet keeps showing what it showed (the page has let the link go).
  const shown = useRef(result)
  if (open) shown.current = result
  const showing = open ? result : shown.current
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
        onOpenAutoFocus={focusOnOpen(showing ? 'input[readonly]' : 'input[name="prospectName"]')}
        lead={<SendIcon aria-hidden className="mb-1 size-5 text-muted-foreground" />}
        title="Send application form"
        description={
          showing ? undefined : 'They fill in their own details and KYC, and you review them.'
        }
      >
        {/* The content unmounts once closed; until then it stays as it was. */}
        <SendBody
          start={start}
          result={showing}
          onResult={onResult}
          guard={guard}
          onClose={onClose}
        />
      </SheetFrame>
    </Sheet>
  )
}

type BodyProps = Omit<SendSheetProps, 'open'> & { guard: Guard }

function SendBody({ start, result, onResult, guard, onClose }: BodyProps) {
  const me = useMe()
  // The projects in the shell's company: the form goes out under the project's company.
  const entityId = useSearch({ from: '/_app/_shell', select: (s) => uuidParam(s.entity) })
  const query = useQuery(projectOptionsQuery(entityId))
  // **Send another** starts a fresh form; the key throws the last one away.
  const [round, setRound] = useState(0)
  if (result) {
    return (
      <SendResult
        result={result}
        guard={guard}
        onAnother={() => {
          setRound((r) => r + 1)
          onResult(null)
        }}
        onDone={onClose}
      />
    )
  }
  if (query.isError && !query.data) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p role="alert" className="text-[13px] text-muted-foreground">
          Projects couldn't load. Check your connection and try again.
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
          className="max-md:h-11"
        >
          Try again
        </Button>
      </div>
    )
  }
  const projects = query.data?.items
  if (!projects) {
    return (
      <div aria-hidden className="flex flex-col gap-4">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex flex-col gap-2">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-10 w-full" />
          </div>
        ))}
      </div>
    )
  }
  if (projects.length === 0) {
    return (
      <p className="text-[13px] text-muted-foreground">
        No projects to send a form for. Forms are sent for a project's units.
      </p>
    )
  }
  const remembered = me.organization ? rememberedSend(me.organization.id) : null
  const projectId = startProject(projects, start.projectId, remembered?.projectId)
  return (
    <SendForm
      key={round}
      projects={projects}
      initial={blankSend(start, projectId, remembered?.phoneCountry)}
      guard={guard}
      onSent={onResult}
      onClose={onClose}
    />
  )
}
