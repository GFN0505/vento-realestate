import { CloudOffIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'

/** A Land & title read on Home that couldn't load: what happened, and Try again. */
export function LandHomeError({
  message,
  onRetry,
  retrying,
}: {
  message: string
  onRetry: () => void
  retrying: boolean
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 rounded-xl border bg-card p-4 text-[13px] text-muted-foreground sm:flex-row sm:items-center sm:p-5"
    >
      <CloudOffIcon aria-hidden className="size-5 shrink-0" strokeWidth={1.8} />
      <p className="flex-1">{message}</p>
      <Button variant="outline" onClick={onRetry} disabled={retrying} className="max-md:h-11">
        Try again
      </Button>
    </div>
  )
}
