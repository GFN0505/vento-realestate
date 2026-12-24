import {
  type ApplicationDetail,
  KYC_DOCUMENT_KIND_LABELS,
  type KycDocumentKind,
} from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { FileDownIcon, FileTextIcon, LoaderCircleIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { SALES_TOAST } from '../../sales-toast'
import { REVIEW_COPY } from './review-words'

/**
 * Downloads a scan held for review through a fresh 5-minute link (audited by the server). Always
 * a download, never opened in a tab: files from outside aren't malware-scanned yet (decision 0047).
 */
async function download(id: string, kind: KycDocumentKind): Promise<void> {
  const { url } = await client.sales.applications.scanLink({ id, kind })
  const a = document.createElement('a')
  a.href = url
  a.rel = 'noopener noreferrer'
  a.download = ''
  document.body.append(a)
  a.click()
  a.remove()
}

/** The ID photo and CAC certificate as tiles, with **Download** for people who may open scans. */
export function ScanTiles({ a }: { a: ApplicationDetail }) {
  const online = useOnline()
  const [busy, setBusy] = useState<KycDocumentKind | null>(null)
  async function run(kind: KycDocumentKind) {
    if (busy) return
    if (!connection.isOnline()) return void toast.error(OFFLINE_SAVE_ERROR, SALES_TOAST)
    setBusy(kind)
    try {
      await download(a.id, kind)
      toast.success(`Downloading ${KYC_DOCUMENT_KIND_LABELS[kind]}`, SALES_TOAST)
    } catch (error) {
      toast.error(apiErrorMessage(error), SALES_TOAST)
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-2">
        {a.files.map((f) => {
          const label = KYC_DOCUMENT_KIND_LABELS[f.kind]
          return (
            <li
              key={f.kind}
              className="flex items-center gap-3 rounded-lg border bg-muted/30 px-3 py-2.5"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-card text-muted-foreground">
                <FileTextIcon aria-hidden className="size-4.5" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-semibold text-[13px]">{label}</span>
                <span className="truncate text-muted-foreground text-xs">
                  {a.number} · held for review
                </span>
              </span>
              {a.can.scan && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void run(f.kind)}
                  disabled={busy !== null || !online}
                  aria-busy={busy === f.kind || undefined}
                  aria-label={`Download ${label}`}
                  className="max-md:h-11"
                >
                  {busy === f.kind ? (
                    <LoaderCircleIcon aria-hidden className="animate-spin" />
                  ) : (
                    <FileDownIcon aria-hidden />
                  )}
                  Download
                </Button>
              )}
            </li>
          )
        })}
      </ul>
      {a.can.scan && <p className="text-muted-foreground text-xs">{REVIEW_COPY.scanHint}</p>}
    </div>
  )
}
