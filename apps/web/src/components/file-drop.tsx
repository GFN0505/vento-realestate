import { acceptFor, FILE_KINDS, FILE_PURPOSES, formatFileSize } from '@vento/shared'
import { useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { buttonVariants } from '@vento/ui/ui/button'
import { CameraIcon, UploadIcon } from 'lucide-react'
import { type ChangeEvent, type DragEvent, type ReactNode, useId, useRef, useState } from 'react'
import { checkFile } from '@/lib/upload/upload-error'
import type { UploadItem } from '@/lib/upload/upload-item'
import type { FileUploads } from '@/lib/upload/use-file-upload'
import { FileRow } from './file-drop-row'
import { useUploadAnnouncement } from './use-upload-announcement'

export type FileDropProps = {
  /** From `useFileUpload`; the form reads `done` and `pendingCount` from the same object. */
  uploads: FileUploads
  /** The zone's main line, e.g. "Drop PDFs or photos here". */
  title?: string
  /** Under the title; defaults to the purpose's size limit. */
  hint?: ReactNode
  /** One file: a new pick replaces the current file once it has uploaded. */
  multiple?: boolean
  /** Offers **Take photo** (the back camera) on phones and tablets. */
  takePhoto?: boolean
  /** A first guess for each file from its name, kept on the row as `guess`. */
  guessType?: (name: string) => string | null
  /** Extra controls under a file, e.g. a document-type picker. */
  renderFile?: (item: UploadItem) => ReactNode
  disabled?: boolean
  className?: string
  /**
   * Readies each picked file before it's checked and uploaded, e.g. a photo re-encoded on the
   * device without its location (KYC). A thrown error's message is shown, and the file isn't added.
   */
  prepare?: (file: File) => Promise<File>
  /** The zone's line while `prepare` runs; defaults to the photo wording. */
  preparingTitle?: string
  /** What the pickers offer, when it's wider than the purpose's kinds (photos `prepare` converts). */
  accept?: string
  /**
   * One file: once it has uploaded the zone folds away and the file's row offers **Replace
   * file**, so the sheet reads as done rather than asking for a file again.
   */
  collapseWhenDone?: boolean
  /** The form has a problem with the file: the zone's border turns destructive. */
  invalid?: boolean
  /** Told when a pick is refused (its message) and when that clears (null). */
  onRefusedChange?: (problem: string | null) => void
}

/** Text or a link dragged over the page isn't a file: no highlight, nothing to drop. */
const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files')

/** A file input dressed as an outline button: the input itself takes focus and the keyboard. */
const pickerClass = cn(
  buttonVariants({ variant: 'outline', size: 'sm' }),
  'relative cursor-pointer max-md:h-11 max-md:px-4 max-md:text-[13px]',
  'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-solid',
  'has-[:disabled]:pointer-events-none has-[:disabled]:opacity-60',
)

export function FileDrop({
  uploads,
  title = 'Drop files here',
  hint,
  multiple = true,
  takePhoto = false,
  guessType,
  renderFile,
  disabled = false,
  className,
  prepare,
  preparingTitle = 'Preparing the photo…',
  accept,
  collapseWhenDone = false,
  invalid = false,
  onRefusedChange,
}: FileDropProps) {
  const [dragging, setDragging] = useState(false)
  const chooser = useRef<HTMLInputElement>(null)
  const coarse = useMediaQuery('(pointer: coarse)')
  const def = FILE_PURPOSES[uploads.purpose]
  const photoTypes = def.kinds.filter((k) => k !== 'pdf').map((k) => FILE_KINDS[k].contentType)
  const [refused, setRefusedState] = useState<string | null>(null)
  const setRefused = (problem: string | null) => {
    setRefusedState(problem)
    onRefusedChange?.(problem)
  }
  const [preparing, setPreparing] = useState(false)
  const refusedId = useId()
  const announcement = useUploadAnnouncement(uploads.items)
  const off = disabled || preparing

  async function take(list: FileList | null) {
    const picked = [...(list ?? [])]
    if (off || picked.length === 0) return
    let files = picked
    if (prepare) {
      setPreparing(true)
      try {
        files = await Promise.all(picked.map(prepare))
      } catch (error) {
        return setRefused(error instanceof Error ? error.message : 'This file could not be added.')
      } finally {
        setPreparing(false)
      }
    }
    const [file] = files
    if (!file) return
    if (multiple) return uploads.add(files, { guessType })
    // One file: a refused pick never costs the file already here.
    const checked = checkFile(uploads.purpose, file)
    setRefused(checked.ok ? null : `${file.name} wasn't added. ${checked.problem}`)
    if (checked.ok) uploads.add([file], { guessType, replace: true })
  }

  function picked(event: ChangeEvent<HTMLInputElement>) {
    void take(event.currentTarget.files)
    // So choosing the same file again (after removing it) still fires a change.
    event.currentTarget.value = ''
  }

  function removed(key: string) {
    uploads.remove(key)
    setRefused(null)
    // A folded zone comes back with its own picker after the render.
    if (collapsed) requestAnimationFrame(() => chooser.current?.focus())
    else chooser.current?.focus()
  }

  const only = uploads.items.length === 1 ? uploads.items[0] : undefined
  const collapsed = collapseWhenDone && !multiple && only?.status === 'done'
  const picker = (label: string) => (
    <label className={pickerClass}>
      <input
        ref={chooser}
        type="file"
        className="sr-only"
        accept={accept ?? acceptFor(uploads.purpose)}
        multiple={multiple}
        disabled={off}
        aria-describedby={refused ? refusedId : undefined}
        onChange={picked}
      />
      {label}
    </label>
  )

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      {!collapsed && (
        // biome-ignore lint/a11y/noStaticElementInteractions: drop target for a mouse; the buttons inside are the accessible way in.
        <div
          data-dragging={dragging || undefined}
          onDragEnter={(e) => {
            if (!hasFiles(e)) return
            e.preventDefault()
            setDragging(!off)
          }}
          onDragOver={(e) => {
            if (hasFiles(e)) e.preventDefault()
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
          }}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            void take(e.dataTransfer.files)
          }}
          className={cn(
            'flex flex-col items-center gap-1.5 rounded-[10px] border-[1.5px] border-border border-dashed bg-muted/60 px-4 py-6 text-center transition-colors duration-150 motion-reduce:transition-none sm:px-6',
            'data-[dragging]:border-selected-border data-[dragging]:bg-selected',
            (invalid || refused) && 'border-destructive',
            off && 'opacity-60',
          )}
        >
          <UploadIcon aria-hidden className="mb-1 size-5 text-muted-foreground" strokeWidth={1.8} />
          <p className="font-semibold text-[13px] text-foreground">
            {preparing ? preparingTitle : title}
          </p>
          <p className="text-muted-foreground text-xs">
            {hint ?? `Up to ${formatFileSize(def.maxBytes)}.`}
          </p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            {picker(multiple ? 'Choose files' : 'Choose file')}
            {takePhoto && coarse && photoTypes.length > 0 && (
              <label className={pickerClass}>
                <input
                  type="file"
                  className="sr-only"
                  accept={photoTypes.join(',')}
                  capture="environment"
                  disabled={off}
                  onChange={picked}
                />
                <CameraIcon aria-hidden />
                Take photo
              </label>
            )}
          </div>
        </div>
      )}
      {refused && (
        <p id={refusedId} role="alert" className="text-destructive text-xs leading-snug">
          {refused}
        </p>
      )}
      {uploads.items.length > 0 && (
        <ul aria-label="Files" className="flex flex-col gap-2">
          {uploads.items.map((item) => (
            <FileRow
              key={item.key}
              item={item}
              onRetry={() => uploads.retry(item.key)}
              onRemove={() => removed(item.key)}
            >
              {collapsed ? picker('Replace file') : renderFile?.(item)}
            </FileRow>
          ))}
        </ul>
      )}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  )
}
