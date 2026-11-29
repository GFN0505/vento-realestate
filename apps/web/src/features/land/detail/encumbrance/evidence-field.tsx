import { CircleAlertIcon } from 'lucide-react'
import { useId } from 'react'
import { FileDrop } from '@/components/file-drop'
import { FieldError } from '@/components/ui/field'
import { failedUploadsLine } from '@/lib/upload/upload-item'
import type { FileUploads } from '@/lib/upload/use-file-upload'

type Props = {
  uploads: FileUploads
  /** "Evidence" or "Evidence of clearance". */
  label: string
  /** The zone's line: "Drop the court order, caveat or other evidence here". */
  title: string
  error: string | null
  disabled: boolean
}

/**
 * One required file that uploads the moment it's dropped or picked (weak networks: it's on its
 * way while the rest is typed). Phones can take a photo of the paper. `data-evidence` is where
 * a missing file sends the cursor.
 */
export function EvidenceField({ uploads, label, title, error, disabled }: Props) {
  const id = useId()
  return (
    <fieldset
      data-evidence
      aria-describedby={error ? `${id}-error` : undefined}
      className="flex min-w-0 flex-col gap-1.5"
    >
      <legend className="mb-1.5 font-semibold text-sm">{label}</legend>
      <FileDrop uploads={uploads} title={title} multiple={false} takePhoto disabled={disabled} />
      {uploads.failedCount > 0 && (
        <p className="flex gap-2 text-[13px] text-destructive">
          <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          {failedUploadsLine(uploads.failedCount)}
        </p>
      )}
      <FieldError id={`${id}-error`} data-evidence-error role="alert">
        {error}
      </FieldError>
    </fieldset>
  )
}
