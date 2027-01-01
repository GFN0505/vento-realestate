import { useOnline } from '@vento/ui/lib/connection'
import { cn } from '@vento/ui/lib/utils'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { CircleAlertIcon, LoaderCircleIcon } from 'lucide-react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { confirmAllText, confirmingText } from './statement-words'
import type { useConfirmExact } from './use-confirm-exact'

type Props = {
  bulk: ReturnType<typeof useConfirmExact>
  /** The server's count and total of naira lines the bulk confirm takes. */
  exact: { count: number; total: string }
}

/**
 * The bulk button (board PaymentMatching's header button, MatchingMobile's bottom bar): "Confirm
 * 31 exact matches · ₦96,400,000.00", then "Confirming 25 of 31…" while it runs. Sticky above the
 * tabs on phones; in the header beside the title from `md`.
 */
export function ConfirmExactButton({ bulk, exact }: Props) {
  const online = useOnline()
  if (exact.count === 0 && !bulk.running) return null
  const label = bulk.progress
    ? confirmingText(bulk.progress.done, bulk.progress.total)
    : confirmAllText(exact.count, exact.total)
  return (
    <div className="max-md:fixed max-md:inset-x-0 max-md:bottom-(--tabbar-height) max-md:z-30 max-md:border-t max-md:bg-background/95 max-md:px-4 max-md:py-2 max-md:backdrop-blur-sm">
      <Button
        onClick={() => void bulk.run()}
        disabled={bulk.running || !online}
        aria-busy={bulk.running || undefined}
        className={cn('w-full tabular-nums max-md:h-12 md:w-auto')}
      >
        {bulk.running && <LoaderCircleIcon aria-hidden className="animate-spin" />}
        {label}
      </Button>
      {/* Progress is said apart from the button, so the button keeps its own name. */}
      <span role="status" aria-live="polite" className="sr-only">
        {bulk.progress ? label : ''}
      </span>
    </div>
  )
}

/** Under the header: why the loop stopped (with **Try again**), and what it skipped. */
export function ConfirmExactNotes({ bulk }: { bulk: ReturnType<typeof useConfirmExact> }) {
  if (!bulk.error && bulk.skipped.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      {bulk.error !== null && (
        <div className="flex flex-col items-start gap-2">
          <SaveErrorAlert error={bulk.error} />
          <Button
            variant="outline"
            size="sm"
            onClick={() => void bulk.run()}
            disabled={bulk.running}
            className="max-md:h-11"
          >
            Try again
          </Button>
        </div>
      )}
      {bulk.skipped.length > 0 && (
        <Alert variant="warning" aria-live="polite">
          <CircleAlertIcon aria-hidden />
          <AlertDescription>
            {bulk.skipped.length === 1
              ? `1 line was skipped: ${bulk.skipped[0]?.words ?? ''}`
              : `${bulk.skipped.length} lines were skipped. They stay on the page with the reason.`}
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}
