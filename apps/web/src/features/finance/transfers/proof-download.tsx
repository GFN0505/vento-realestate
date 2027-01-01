import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { Button } from '@vento/ui/ui/button'
import { DownloadIcon, LoaderCircleIcon, PaperclipIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { followLink } from '@/lib/pdf-share'
import { TRANSFERS_COPY } from './transfers-words'

/**
 * The buyer's bank receipt (B3b): **Download** only, never previewed inside the app (it is an
 * unscanned file from outside). Each press asks for a fresh 60-second link, audited on the
 * server; the link is followed at once and never kept, shown or logged.
 */
export function ProofDownload({ id }: { id: string }) {
  const [pending, setPending] = useState(false)
  async function download() {
    if (pending) return
    setPending(true)
    try {
      const { url } = await client.payments.transferProof({ id })
      followLink(url)
    } catch (caught) {
      toast.error(apiErrorMessage(caught))
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[10px] border bg-muted/40 px-3.5 py-2.5 text-[13px]">
      <span className="flex min-w-0 items-start gap-2">
        <PaperclipIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <span className="flex flex-col">
          <span className="font-medium">{TRANSFERS_COPY.proof}</span>
          <span className="text-muted-foreground text-xs">{TRANSFERS_COPY.proofNote}</span>
        </span>
      </span>
      <Button
        variant="outline"
        size="sm"
        onClick={() => void download()}
        disabled={pending}
        aria-busy={pending || undefined}
        className="max-md:h-11"
      >
        {pending ? (
          <LoaderCircleIcon aria-hidden className="animate-spin" />
        ) : (
          <DownloadIcon aria-hidden />
        )}
        {pending ? TRANSFERS_COPY.downloading : TRANSFERS_COPY.download}
      </Button>
    </div>
  )
}
