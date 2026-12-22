import { Link } from '@tanstack/react-router'
import { EllipsisIcon, FileSpreadsheetIcon, HistoryIcon } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import { cn } from '@/lib/utils'
import { preloadRegisterHistory } from './register-history'

const item = 'max-md:min-h-11'

/**
 * The Units pages' ⋯ (plan §6): **Import sales register** for Owners and Admins on a writable
 * project, and **Import history** for anyone with Sales view. Nothing to show, no ⋯.
 */
export function UnitsImportMenu({
  projectId,
  canImport,
  onHistory,
}: {
  projectId: string
  canImport: boolean
  /** Null without Sales view or Excel import. */
  onHistory: (() => void) | null
}) {
  if (!canImport && !onHistory) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="More units actions"
        className={cn(menuTrigger, 'shrink-0')}
        onPointerEnter={preloadRegisterHistory}
      >
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {canImport && (
          <DropdownMenuItem asChild className={item}>
            <Link to="/sales/import" search={{ project: projectId }} preload="intent">
              <FileSpreadsheetIcon aria-hidden />
              Import sales register
            </Link>
          </DropdownMenuItem>
        )}
        {onHistory && (
          <DropdownMenuItem onSelect={onHistory} className={item}>
            <HistoryIcon aria-hidden />
            Import history
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The empty Units tab's second action: **Import from Excel**, beside Add units. */
export function ImportFromExcel({ projectId }: { projectId: string }) {
  return (
    <Link
      to="/sales/import"
      search={{ project: projectId }}
      preload="intent"
      className={buttonVariants({ variant: 'outline', className: 'max-md:h-11' })}
    >
      <FileSpreadsheetIcon aria-hidden />
      Import from Excel
    </Link>
  )
}
