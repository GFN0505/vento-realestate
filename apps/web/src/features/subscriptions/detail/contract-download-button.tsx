import { DownloadIcon, LoaderCircleIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ContractDownload } from './use-contract-actions'

/** **Download** a contract version, with its own pending state; the others wait meanwhile. */
export function DownloadButton({
  downloads,
  id,
  label,
}: {
  downloads: ContractDownload
  id: string
  label: string
}) {
  const pending = downloads.busy === id
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={downloads.busy !== null}
      aria-busy={pending || undefined}
      aria-label={label}
      onClick={() => void downloads.download(id)}
      className="max-md:h-11"
    >
      {pending ? (
        <LoaderCircleIcon aria-hidden className="animate-spin" />
      ) : (
        <DownloadIcon aria-hidden />
      )}
      Download
    </Button>
  )
}
