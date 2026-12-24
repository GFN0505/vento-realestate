import { formatFileSize, type KycDetail } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { FileTextIcon, ImageIcon, LoaderCircleIcon } from 'lucide-react'
import type { ReactNode } from 'react'

type KycFile = NonNullable<KycDetail['idScan']>

/**
 * A KYC document as a tile (the vendors' certificate pattern): its kind, type, size and when it
 * was added, with **Download** for people who may open it (Compliance edit, owner answer 2).
 */
export function KycFileTile({
  file,
  onView,
  opening,
  extra,
}: {
  file: KycFile
  onView: (() => void) | null
  opening: boolean
  /** Another action beside View (the KYC sheet's **Replace**). */
  extra?: ReactNode
}) {
  const photo = file.contentType.startsWith('image/')
  const Icon = photo ? ImageIcon : FileTextIcon
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-muted/30 px-3 py-2.5">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-card text-muted-foreground">
        <Icon aria-hidden className="size-4.5" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-semibold text-[13px]">{file.name}</span>
        <span className="truncate text-muted-foreground text-xs">
          {photo ? 'Photo' : 'PDF'} · {formatFileSize(file.sizeBytes)} · added{' '}
          {formatDate(file.addedAt)}
        </span>
      </span>
      {onView && (
        <Button
          variant="outline"
          size="sm"
          onClick={onView}
          disabled={opening}
          aria-label={`Download ${file.name.toLowerCase()}`}
          className="max-md:h-11"
        >
          {opening && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          Download
        </Button>
      )}
      {extra}
    </div>
  )
}
