import { cn } from '@vento/ui/lib/utils'
import { buttonVariants } from '@vento/ui/ui/button'
import { CircleCheckIcon, FileSpreadsheetIcon, LoaderCircleIcon } from 'lucide-react'
import { type DragEvent, type ReactNode, useId, useState } from 'react'
import { FILE_ACCEPT } from './read-file'

type Props = {
  /** The ask, or once a file is read, the file itself (name, rows, columns). */
  title: ReactNode
  /** A file has been read: a tick instead of the sheet icon. */
  done?: boolean
  hint: string
  choose: string
  reading: boolean
  onFile: (file: File) => void
  className?: string
}

const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files')

/**
 * Drop an .xlsx or .csv, or **Choose file** (the input itself takes focus and the keyboard).
 * One file; reading starts at once and the zone says so.
 */
export function FilePick({ title, done = false, hint, choose, reading, onFile, className }: Props) {
  const id = useId()
  const [dragging, setDragging] = useState(false)
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: drop target for a mouse; Choose file inside is the accessible way in.
    <div
      onDragOver={(e) => {
        if (!hasFiles(e) || reading) return
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        setDragging(false)
        // A second file dropped while one is being read is ignored (S5).
        if (reading) return
        const file = e.dataTransfer.files[0]
        if (file) onFile(file)
      }}
      className={cn(
        'flex flex-col items-center gap-3 rounded-xl border border-dashed bg-card px-6 py-10 text-center transition-colors',
        dragging && 'border-brand bg-selected',
        className,
      )}
    >
      <span
        className={cn(
          'flex size-12 items-center justify-center rounded-xl bg-muted text-muted-foreground',
          done && !reading && 'bg-status-emerald-bg text-status-emerald-fg',
        )}
      >
        {reading ? (
          <LoaderCircleIcon
            aria-hidden
            className="size-6 animate-spin motion-reduce:animate-none"
          />
        ) : done ? (
          <CircleCheckIcon aria-hidden className="size-6" strokeWidth={1.7} />
        ) : (
          <FileSpreadsheetIcon aria-hidden className="size-6" strokeWidth={1.7} />
        )}
      </span>
      <div className="max-w-full break-words font-semibold">{title}</div>
      <p
        id={`${id}-hint`}
        role="status"
        aria-live="polite"
        className="text-muted-foreground text-sm"
      >
        {hint}
      </p>
      <label
        className={cn(
          buttonVariants({ variant: 'outline' }),
          'relative cursor-pointer max-md:h-11',
          'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-solid',
          reading && 'pointer-events-none opacity-60',
        )}
      >
        {choose}
        <input
          type="file"
          accept={FILE_ACCEPT}
          disabled={reading}
          aria-describedby={`${id}-hint`}
          className="absolute inset-0 cursor-pointer opacity-0"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (file) onFile(file)
          }}
        />
      </label>
    </div>
  )
}
