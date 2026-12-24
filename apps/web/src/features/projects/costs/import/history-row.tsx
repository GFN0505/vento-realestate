import { Link } from '@tanstack/react-router'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { StatusBadge, type StatusTone } from '@vento/ui/components/status-badge'
import { Button, buttonVariants } from '@vento/ui/ui/button'
import type { ReactNode } from 'react'
import { IMPORT_COPY } from './import-words'

type Props = {
  title: string
  tone: StatusTone
  status: string
  /** "Kunle Ojo · 1 Dec 2026, 10:04 · 612 items · ₦3,100,000,000.00" */
  meta: string
  note?: ReactNode
  actions?: ReactNode
}

/**
 * One import in Import history, the same card for this project's and your waiting ones elsewhere
 * (UI review 16): the file, its status (under the name on phones), what and when, the actions.
 */
export function HistoryRow({ title, tone, status, meta, note, actions }: Props) {
  return (
    <li className="flex flex-col gap-1.5 px-3 py-3 text-sm">
      <span className="flex flex-col items-start gap-1 sm:flex-row sm:justify-between sm:gap-3">
        <span className="min-w-0 break-words font-medium">{title}</span>
        <StatusBadge tone={tone} className="shrink-0">
          {status}
        </StatusBadge>
      </span>
      <span className="text-muted-foreground text-xs tabular-nums">{meta}</span>
      {note && <span className="text-muted-foreground text-xs">{note}</span>}
      {actions && <span className="flex flex-wrap gap-2">{actions}</span>}
    </li>
  )
}

const small = { variant: 'outline', size: 'sm', className: 'max-md:h-11 md:text-sm' } as const

/** **Continue** and **Cancel import** for one of your waiting imports. */
export function WaitingActions({
  projectId,
  jobId,
  label,
  onCancel,
}: {
  projectId: string
  jobId: string
  /** Which one, for screen readers, when the list spans projects. */
  label?: string
  onCancel: () => void
}) {
  return (
    <>
      <Link
        to="/projects/$projectId/import-boq"
        params={{ projectId }}
        search={{ step: 'preview', job: jobId }}
        aria-label={label ? `Continue ${label}` : undefined}
        className={buttonVariants(small)}
      >
        Continue
      </Link>
      <Button
        variant="ghost"
        size="sm"
        className="max-md:h-11 md:text-sm"
        aria-label={label ? `Cancel import ${label}` : undefined}
        onClick={onCancel}
      >
        {IMPORT_COPY.cancelImport}
      </Button>
    </>
  )
}

/** Cancelling discards the staged rows for good, so it asks (UI review 9). */
export function CancelImportDialog({
  open,
  onOpenChange,
  pending,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  pending: boolean
  onConfirm: () => void
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={IMPORT_COPY.cancelTitle}
      cancelLabel={IMPORT_COPY.keepWaiting}
      confirmLabel={IMPORT_COPY.cancelImport}
      destructive
      pending={pending}
      onConfirm={onConfirm}
    >
      {IMPORT_COPY.cancelBody}
    </ConfirmDialog>
  )
}
