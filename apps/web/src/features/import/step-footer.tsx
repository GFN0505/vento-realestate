import { LoaderCircleIcon } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { Button } from '@/components/ui/button'
import type { ImportStep } from './step-rules'

/** Rows going to the server: how many so far, then the check. */
export type Sending = { sent: number; total: number; checking: boolean } | null

/**
 * The steps' action strip: sticky above the tabs on phones, opaque with a blur like the other
 * sticky bars (UI review 2), and a spacer under the page so its last row isn't hidden; on a
 * desktop, Back left and the primary right.
 */
export function StepBar({ children }: { children: ReactNode }) {
  return (
    <>
      <div aria-hidden className="h-4 md:hidden" />
      <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 flex items-center gap-2 border-t bg-background/95 px-4 py-2 backdrop-blur-sm md:static md:border-0 md:bg-transparent md:p-0 md:backdrop-blur-none">
        {children}
      </div>
    </>
  )
}

type Props = {
  step: ImportStep
  backOff: boolean
  nextOff: boolean
  onBack: () => void
  onNext: () => void
  sending: Sending
  needsFix: number | undefined
}

const NEXT: Partial<Record<ImportStep, string>> = {
  upload: 'Next',
  map: 'Check rows',
  preview: 'Continue to import',
}

/**
 * Back and Next under every step, with what's happening between them: "Sending rows… 500 of
 * 612", "Checking rows…", "3 rows still need fixing.", which a disabled Next points to. Back is
 * off while rows are sending (C1); the Import step has its own strip.
 */
export function StepFooter({ step, backOff, nextOff, onBack, onNext, sending, needsFix }: Props) {
  const id = useId()
  const label = NEXT[step]
  const status = sending
    ? sending.checking
      ? 'Checking rows…'
      : `Sending rows… ${sending.sent.toLocaleString('en-NG')} of ${sending.total.toLocaleString('en-NG')}`
    : needsFix && needsFix > 0
      ? `${needsFix} ${needsFix === 1 ? 'row still needs' : 'rows still need'} fixing.`
      : ''
  return (
    <StepBar>
      {step !== 'upload' && (
        <Button variant="outline" onClick={onBack} disabled={backOff} className="max-md:h-11">
          Back
        </Button>
      )}
      <span id={id} role="status" className="flex-1 text-muted-foreground text-sm tabular-nums">
        {status}
      </span>
      {label && (
        <Button
          onClick={onNext}
          disabled={nextOff}
          aria-describedby={nextOff && status ? id : undefined}
          className="max-md:h-11"
        >
          {sending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {label}
        </Button>
      )}
    </StepBar>
  )
}
