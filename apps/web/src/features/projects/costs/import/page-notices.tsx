import { Link } from '@tanstack/react-router'
import { ArrowLeftIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { IMPORT_COPY } from './import-words'

const box = 'rounded-lg border bg-muted/40 px-4 py-3 text-sm'

/** Why this person can't import here: a read-only project, or no permission to add items. */
export function CantImport({ readOnly }: { readOnly: boolean }) {
  return (
    <p role="status" className={box}>
      {readOnly
        ? 'This project is read-only, so a BoQ can’t be imported into it.'
        : IMPORT_COPY.notAllowed}
    </p>
  )
}

/**
 * A job in the address that isn't this person's waiting import here (S4, C3): said in place, with
 * the way back to Upload as the one action; the steps read from the start (UI review 4).
 */
export function JobGone({ children, onChoose }: { children: ReactNode; onChoose: () => void }) {
  return (
    <div role="alert" className={`flex flex-col items-start gap-2 ${box}`}>
      {children}
      <Button onClick={onChoose} className="max-md:h-11">
        Choose a file
      </Button>
    </div>
  )
}

/** Checking again from Map after fixes in the preview starts over, so it asks first. */
export function RecheckDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={IMPORT_COPY.recheckTitle}
      confirmLabel={IMPORT_COPY.recheck}
      onConfirm={onConfirm}
    >
      {IMPORT_COPY.recheckBody}
    </ConfirmDialog>
  )
}

/** "← Lekki Pearl": back to the project's BoQ (asks first mid-import). */
export function BackToProject({ projectId, name }: { projectId: string; name: string }) {
  return (
    <Link
      to="/projects/$projectId"
      params={{ projectId }}
      search={{ tab: 'boq' }}
      className="inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-muted-foreground text-sm outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
    >
      <ArrowLeftIcon aria-hidden className="size-4" />
      {name}
    </Link>
  )
}
