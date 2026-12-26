import { Alert, AlertDescription, AlertTitle } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { SparklesIcon, XIcon } from 'lucide-react'
import { useState } from 'react'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { chartReadyNoted, forgetChartReady } from './chart-ready'
import { CHART_COPY } from './chart-words'

/**
 * "Your chart is ready" once: the list that copied the template says so (`setUpNow`), and later
 * answers don't, so the note stays until it's dismissed (or the tab is reloaded).
 */
export function useReadyAlert(answered: boolean) {
  const [dismissed, setDismissed] = useState(false)
  return {
    shown: answered && chartReadyNoted() && !dismissed,
    dismiss: () => {
      forgetChartReady()
      setDismissed(true)
    },
  }
}

export function ReadyAlert({ onDismiss }: { onDismiss: () => void }) {
  return (
    <Alert variant="success" role="status" className="pr-12">
      <SparklesIcon aria-hidden />
      <AlertTitle>{CHART_COPY.readyTitle}</AlertTitle>
      <AlertDescription>{CHART_COPY.ready}</AlertDescription>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Dismiss"
        onClick={onDismiss}
        className="absolute top-1.5 right-1.5 size-11 md:size-8"
      >
        <XIcon aria-hidden />
      </Button>
    </Alert>
  )
}

/** With one company picked: whose On and Off the page shows, and the way back to all. */
export function ChartCompanyLine({ name }: { name: string }) {
  const entity = useCurrentEntity()
  return (
    <p className="-mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
      <span>
        On and off in <span className="font-medium text-foreground">{name}</span>
      </span>
      {!entity.locked && (
        <button
          type="button"
          onClick={() => entity.select(null)}
          className="rounded-sm font-semibold text-primary underline-offset-2 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
        >
          Show all companies
        </button>
      )}
    </p>
  )
}

/**
 * The same note where Accounting opens (Journals, the reports' company cards): Books settings'
 * list there is the read that copied the template, so the chart's own list won't say it again.
 */
export function ChartReadyNote({ answered }: { answered: boolean }) {
  const ready = useReadyAlert(answered)
  return ready.shown ? <ReadyAlert onDismiss={ready.dismiss} /> : null
}
