import type { KycDetail } from '@vento/shared'
import { useState } from 'react'
import { FileDrop } from '@/components/file-drop'
import { Button } from '@/components/ui/button'
import { LEGEND } from '@/features/vendors/pick-chips'
import { preparePhotoFile } from '@/lib/upload/prepare-photo'
import { ID_PHOTO_SIZE } from '@/lib/upload/resize-photo'
import type { FileUploads } from '@/lib/upload/use-file-upload'
import { KycFileTile } from './kyc-file-tile'

type Props = {
  id: string
  label: string
  /** The document on file now, if any. */
  current: NonNullable<KycDetail['idScan']> | null
  uploads: FileUploads
  /** A new ID number needs a photo of the new ID (the old one stays as history). */
  newNeeded: boolean
  onView: (() => void) | null
  opening: boolean
  error: string | undefined
}

/** Photos are written again on this device as JPEGs without location data (owner answer 12). */
const prepare = (file: File) => preparePhotoFile(file, ID_PHOTO_SIZE)
const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif'

/**
 * A KYC document: the ID scan or the CAC certificate. The one on file shows as a tile with
 * **Download** and **Replace**; replacing keeps the old one in the history (AML evidence).
 */
export function KycDocument({
  id,
  label,
  current,
  uploads,
  newNeeded,
  onView,
  opening,
  error,
}: Props) {
  const [replacing, setReplacing] = useState(false)
  const drop = !current || replacing || newNeeded
  return (
    <div id={id} tabIndex={-1} className="flex flex-col gap-2 outline-hidden">
      <p className={LEGEND}>{label}</p>
      {current && !drop && (
        <KycFileTile
          file={current}
          onView={onView}
          opening={opening}
          extra={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setReplacing(true)}
              className="max-md:h-11"
            >
              Replace
            </Button>
          }
        />
      )}
      {drop && (
        <FileDrop
          uploads={uploads}
          multiple={false}
          takePhoto
          prepare={prepare}
          accept={ACCEPT}
          title="Take a photo, or choose a PDF or photo"
          hint="Photos are prepared on this phone, without their location. Up to 10 MB."
        />
      )}
      {newNeeded && current && (
        <p className="text-muted-foreground text-xs">
          Add a photo of the new ID too. The old one stays in the history.
        </p>
      )}
      {error && (
        <p role="alert" className="text-[13px] text-destructive leading-snug">
          {error}
        </p>
      )}
    </div>
  )
}
