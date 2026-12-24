import { Link } from '@tanstack/react-router'
import { EmptyState } from '@vento/ui/components/empty-state'
import { cn } from '@vento/ui/lib/utils'
import { Button, buttonVariants } from '@vento/ui/ui/button'
import { CloudOffIcon, FileSpreadsheetIcon, PlusIcon, SearchXIcon, TableIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { COSTS_COPY } from './costs-words'
import { preloadItemSheet } from './item-sheet-lazy'

export function AddItemButton({
  onClick,
  className,
  variant = 'default',
}: {
  onClick: () => void
  className?: string
  variant?: 'default' | 'outline'
}) {
  return (
    <Button
      variant={variant}
      onClick={onClick}
      onPointerEnter={preloadItemSheet}
      onFocus={preloadItemSheet}
      className={cn('max-md:h-11', className)}
    >
      <PlusIcon aria-hidden />
      {COSTS_COPY.addItem}
    </Button>
  )
}

/** **Import BoQ**: the page beside the project (its parser loads only after a file is picked). */
export function ImportBoqLink({
  projectId,
  variant = 'default',
  className,
}: {
  projectId: string
  variant?: 'default' | 'outline'
  className?: string
}) {
  return (
    <Link
      to="/projects/$projectId/import-boq"
      params={{ projectId }}
      preload="intent"
      className={buttonVariants({ variant, className: cn('max-md:h-11', className) })}
    >
      <FileSpreadsheetIcon aria-hidden />
      {COSTS_COPY.importBoq}
    </Link>
  )
}

/** No items at all (spec UI copy): import the QS's file, or add items by hand. */
export function BoqEmpty({
  onAdd,
  importTo,
  menu,
  addQuiet = false,
}: {
  onAdd: (() => void) | null
  /** Import BoQ is the primary (here or in the phone's sticky bar): Add item is outlined. */
  addQuiet?: boolean
  /** The project, when the person may import (Excel import in the plan, Projects create). */
  importTo: string | null
  /** The ⋯ with Import history: an undone or waiting import is still reachable here (C4). */
  menu: ReactNode
}) {
  return (
    <EmptyState
      icon={TableIcon}
      action={
        (importTo || onAdd || menu) && (
          <div className="flex flex-wrap items-center justify-center gap-2">
            {importTo && <ImportBoqLink projectId={importTo} />}
            {onAdd && (
              <AddItemButton
                onClick={onAdd}
                variant={importTo || addQuiet ? 'outline' : 'default'}
              />
            )}
            {menu}
          </div>
        )
      }
    >
      {importTo || addQuiet || onAdd === null ? COSTS_COPY.boqEmpty : COSTS_COPY.boqEmptyByHand}
    </EmptyState>
  )
}

/** The search or a phase matched nothing. */
export function BoqFilteredEmpty({ onClear }: { onClear: () => void }) {
  return (
    <EmptyState
      icon={SearchXIcon}
      action={
        <Button variant="outline" onClick={onClear} className="max-md:h-11">
          Clear search
        </Button>
      }
    >
      {COSTS_COPY.boqFilteredEmpty}
    </EmptyState>
  )
}

export function CostsError({
  message,
  onRetry,
  retrying,
}: {
  message: string
  onRetry: () => void
  retrying: boolean
}) {
  return (
    <EmptyState
      icon={CloudOffIcon}
      action={
        <Button variant="outline" onClick={onRetry} disabled={retrying} className="max-md:h-11">
          Try again
        </Button>
      }
    >
      <span role="alert">{message}</span>
    </EmptyState>
  )
}
