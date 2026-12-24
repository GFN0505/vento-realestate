import { useQuery } from '@tanstack/react-query'
import { applicationExpiryText, firstName } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Input } from '@vento/ui/ui/input'
import { CheckIcon, CopyIcon, LoaderCircleIcon, PrinterIcon, Share2Icon } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { toast } from 'sonner'
import { entitiesQuery } from '@/features/entity/use-current-entity'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { SALES_TOAST } from '../sales-toast'
import { shareText } from './applications-words'
import { useResultGuard } from './send-result-guard'
import type { SendOutcome } from './send-sheet-lazy'
import { usePrintForm } from './use-print-form'

type Props = {
  result: SendOutcome
  guard: Guard
  onAnother: () => void
  onDone: () => void
}

const canShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function'

/**
 * The link, shown once (the server keeps only its hash): **Share** to WhatsApp on a phone,
 * **Copy link** anywhere, **Print form** for paper. **Send another** starts a fresh form on the
 * same project; **Done** goes back to where the sheet was opened.
 */
export function SendResult({ result, guard, onAnother, onDone }: Props) {
  const id = useId()
  const online = useOnline()
  const print = usePrintForm()
  const { application, url } = result
  const name = application.applicantName
  const share = canShare()
  const company = useQuery(entitiesQuery()).data?.items.find((c) => c.id === application.entityId)
  const [kept, setKept] = useState(false)
  const [copied, setCopied] = useState(false)
  const closing = useResultGuard(kept, guard, onDone)
  const keep = () => {
    setKept(true)
    closing.release()
  }
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      keep()
      setCopied(true)
      toast.success('Link copied', SALES_TOAST)
    } catch {
      toast.error("Couldn't copy. Select the link and copy it.", SALES_TOAST)
      document.getElementById(`${id}-url`)?.focus()
    }
  }

  async function shareLink() {
    const text = shareText({
      name,
      project: application.project.name,
      company: company?.name ?? null,
      expiresAt: application.expiresAt,
    })
    try {
      await navigator.share({ text, url })
      keep()
    } catch {
      // Dismissed: nothing was sent, and the link stays on screen.
    }
  }

  return (
    <div className="flex min-h-full flex-col gap-5">
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-full border border-status-emerald-border bg-status-emerald-bg text-status-emerald-fg"
        >
          <CheckIcon className="size-4.5" />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="font-heading font-semibold text-[15px]">
            {name ? `Link ready for ${firstName(name)}` : 'Link ready'}
          </h3>
          <p className="text-[13px] text-muted-foreground tabular-nums">
            {application.number} · {application.project.name}
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Input
          id={`${id}-url`}
          readOnly
          value={url}
          aria-label="Application link"
          aria-describedby={`${id}-ends`}
          onFocus={(e) => e.currentTarget.select()}
          className="font-mono text-[13px]"
        />
        <div id={`${id}-ends`} className="flex flex-col gap-0.5 text-muted-foreground text-xs">
          <p>It works once and expires on {applicationExpiryText(application.expiresAt)}.</p>
          {result.replaced && <p>The earlier link ({result.replaced}) no longer works.</p>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {share && (
          <Button
            type="button"
            onClick={() => void shareLink()}
            className="max-md:h-11 max-md:flex-1"
          >
            <Share2Icon aria-hidden />
            Share
          </Button>
        )}
        <Button
          type="button"
          variant={share ? 'outline' : 'default'}
          onClick={() => void copy()}
          className="max-md:h-11 max-md:flex-1"
        >
          {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
          {/* The width holds as the word changes. */}
          <span className="grid">
            <span className={cn('col-start-1 row-start-1', copied && 'invisible')}>Copy link</span>
            <span
              aria-live="polite"
              className={cn('col-start-1 row-start-1', !copied && 'invisible')}
            >
              {copied ? 'Copied' : ''}
            </span>
          </span>
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={print.busy || !online}
          aria-busy={print.busy || undefined}
          onClick={() => void print.print(application.project.id, application.project.name)}
          className={cn('max-md:h-11', share && 'max-md:w-full')}
        >
          {print.busy ? (
            <LoaderCircleIcon aria-hidden className="animate-spin" />
          ) : (
            <PrinterIcon aria-hidden />
          )}
          Print form
        </Button>
      </div>
      <SheetFooter>
        <div className="flex gap-2 sm:justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              closing.release()
              onAnother()
            }}
            className="max-md:h-11 max-md:flex-1"
          >
            Send another
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              closing.release()
              onDone()
            }}
            className="max-md:h-11 max-md:flex-1"
          >
            Done
          </Button>
        </div>
      </SheetFooter>
      {closing.dialog}
    </div>
  )
}
