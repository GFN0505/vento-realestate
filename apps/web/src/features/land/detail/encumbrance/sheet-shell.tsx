import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import type { LucideIcon } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import type { Guard } from '../../parcel-sheet/sheet-parts'

type Props = {
  open: boolean
  title: string
  description: string
  icon: LucideIcon
  /** Rose for a claim being recorded; the brand tile otherwise. */
  tone?: 'brand' | 'rose'
  onClose: () => void
  /** A fresh form for each opening (`key` changes), with the guard it fills in. */
  children: (props: { key: number; guard: Guard }) => ReactNode
}

/**
 * The encumbrance sheets' frame (side sheet, full screen on phones, like Update title stage):
 * held in the address so Back closes it, and closing with changes asks first.
 */
export function EncumbranceSheetShell({
  open,
  title,
  description,
  icon: Icon,
  tone = 'brand',
  onClose,
  children,
}: Props) {
  const height = useVisualViewportHeight(open)
  const guard: Guard = useRef(null)
  const [opening, setOpening] = useState({ open: false, count: 0 })
  if (open !== opening.open) setOpening({ open, count: opening.count + (open ? 1 : 0) })

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        onClose()
      }}
    >
      <SheetFrame
        height={height}
        lead={<SheetIcon icon={Icon} tone={tone} />}
        title={title}
        description={description}
      >
        {children({ key: opening.count, guard })}
      </SheetFrame>
    </Sheet>
  )
}

/** The header's icon tile: rose for a claim being recorded, the brand tile otherwise. */
export function SheetIcon({
  icon: Icon,
  tone = 'brand',
}: {
  icon: LucideIcon
  tone?: 'brand' | 'rose'
}) {
  return (
    <span
      aria-hidden
      className={
        tone === 'rose'
          ? 'mb-2 flex size-11 items-center justify-center rounded-xl border border-status-rose-border bg-status-rose-bg text-status-rose-fg'
          : 'tile-gradient mb-2 flex size-11 items-center justify-center rounded-xl text-tile-icon'
      }
    >
      <Icon className="size-5" strokeWidth={1.8} />
    </span>
  )
}

/** "Discard this encumbrance?" from Cancel, Esc, Back or a link while the sheet has changes. */
export function DiscardConfirm({
  open,
  title,
  body,
  onKeepEditing,
  onDiscard,
}: {
  open: boolean
  title: string
  body: string
  onKeepEditing: () => void
  onDiscard: () => void
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => !next && onKeepEditing()}
      title={title}
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      destructive
      onConfirm={onDiscard}
    >
      {body}
    </ConfirmDialog>
  )
}

/** The first field with a problem gets the cursor (a missing file, its chooser), mid-sheet. */
export function focusFirstError(formId: string) {
  window.requestAnimationFrame(() => {
    const field =
      document.querySelector<HTMLElement>(`#${formId} [aria-invalid="true"]`) ??
      document.querySelector<HTMLElement>(`#${formId} [data-evidence] input[type="file"]`)
    const shown =
      document.querySelector<HTMLElement>(`#${formId} [aria-invalid="true"]`) ??
      document.querySelector<HTMLElement>(`#${formId} [data-evidence]`)
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    shown?.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' })
    field?.focus({ preventScroll: true })
  })
}
