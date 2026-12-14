import {
  APPLICATION_WORDS,
  applicationExpiryText,
  firstName,
  type SendApplicationOutput,
} from '@vento/shared'
import { CheckIcon, CopyIcon, LoaderCircleIcon, PrinterIcon, Share2Icon } from 'lucide-react'
import { useId } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useOnline } from '@/lib/connection'
import { cn } from '@/lib/utils'
import { SALES_TOAST } from '../sales-toast'
import { usePrintForm } from './use-print-form'

type Props = {
  result: SendApplicationOutput
  onAnother: () => void
  onDone: () => void
}

const canShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function'

/**
 * The link, shown once (the server keeps only its hash): **Share** to WhatsApp on a phone,
 * **Copy link** anywhere, **Print form** for paper. **Send another** starts a fresh form on the
 * same project; **Done** goes back to where the sheet was opened.
 */
export function SendResult({ result, onAnother, onDone }: Props) {
  const id = useId()
  const online = useOnline()
  const print = usePrintForm()
  const { application, url } = result
  const name = application.applicantName
  const share = canShare()

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      toast.success('Link copied', SALES_TOAST)
    } catch {
      toast.error("Couldn't copy. Select the link and copy it.", SALES_TOAST)
      document.getElementById(`${id}-url`)?.focus()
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
        <p id={`${id}-ends`} className="text-muted-foreground text-xs">
          It works once and expires on {applicationExpiryText(application.expiresAt)}.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {share && (
          <Button
            type="button"
            onClick={() =>
              void navigator
                .share({ title: APPLICATION_WORDS.title(application.project.name), url })
                .catch(() => {})
            }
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
          <CopyIcon aria-hidden />
          Copy link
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
            onClick={onAnother}
            className="max-md:h-11 max-md:flex-1"
          >
            Send another
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={onDone}
            className="max-md:h-11 max-md:flex-1"
          >
            Done
          </Button>
        </div>
      </SheetFooter>
    </div>
  )
}
