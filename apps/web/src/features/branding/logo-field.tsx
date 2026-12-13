import { useEffect, useMemo, useState } from 'react'
import { FileDrop } from '@/components/file-drop'
import { Button } from '@/components/ui/button'
import { prepareLogoFile } from '@/lib/upload/prepare-logo'
import type { FileUploads } from '@/lib/upload/use-file-upload'
import { BRANDING_COPY } from './branding-words'

type Props = {
  id: string
  /** From the form: its save waits for this upload. */
  uploads: FileUploads
  /** The logo the form will save: the stored one, a new upload, or none. */
  logoFileId: string | null
  /** The stored logo's 5-minute link (null once removed or replaced). */
  storedUrl: string | null
  readOnly: boolean
  onRemove: () => void
  error: string | null
}

const ACCEPT = 'image/png,image/jpeg,.png,.jpg,.jpeg'

/**
 * The logo, on a white plate as documents print it. **Replace** opens the drop zone (the stored
 * logo stays until a new one has uploaded); **Remove** goes back to the name as a wordmark.
 */
export function LogoField({
  id,
  uploads,
  logoFileId,
  storedUrl,
  readOnly,
  onRemove,
  error,
}: Props) {
  const [replacing, setReplacing] = useState(false)
  const uploaded = uploads.done.at(-1)
  const local = useObjectUrl(uploaded?.fileId === logoFileId ? uploaded?.file : undefined)
  const src = local ?? (logoFileId ? storedUrl : null)
  const busy = uploads.items.length > 0 && !uploaded
  // A new logo is in: the drop zone gives way to it.
  const doneKey = uploaded?.key
  useEffect(() => {
    if (doneKey) setReplacing(false)
  }, [doneKey])
  const showDrop = !readOnly && (!src || replacing || busy)

  return (
    <div id={id} tabIndex={-1} className="flex flex-col gap-3 outline-hidden">
      {src && !busy && (
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-20 w-44 items-center justify-center rounded-lg border bg-document p-3">
            <img
              src={src}
              alt={BRANDING_COPY.logo}
              width={160}
              height={56}
              className="max-h-full max-w-full object-contain"
            />
          </div>
          {!readOnly && (
            <div className="flex gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setReplacing(true)}
                className="max-md:h-11"
              >
                {BRANDING_COPY.replace}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  uploads.reset()
                  setReplacing(false)
                  onRemove()
                }}
                className="text-muted-foreground max-md:h-11"
              >
                {BRANDING_COPY.remove}
              </Button>
            </div>
          )}
        </div>
      )}
      {!src && readOnly && (
        <p className="text-[13px] text-muted-foreground">{BRANDING_COPY.logoNone}</p>
      )}
      {showDrop && (
        <FileDrop
          uploads={uploads}
          multiple={false}
          prepare={prepareLogoFile}
          preparingTitle="Preparing the logo…"
          accept={ACCEPT}
          title={BRANDING_COPY.logoDrop}
          hint={BRANDING_COPY.logoHint}
        />
      )}
      {error && (
        <p role="alert" className="text-[13px] text-destructive leading-snug">
          {error}
        </p>
      )}
    </div>
  )
}

/** A short-lived address for a file on this device, released when it changes or unmounts. */
function useObjectUrl(file: File | undefined): string | null {
  const url = useMemo(() => (file ? URL.createObjectURL(file) : null), [file])
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])
  return url
}
