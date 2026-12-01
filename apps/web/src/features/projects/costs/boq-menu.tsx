import { EllipsisIcon, HistoryIcon } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import { COSTS_COPY } from './costs-words'
import { preloadImportHistory } from './import/import-history-lazy'

/** The BoQ's ⋯: **Import history** (the project's imports, with Undo for 7 days). */
export function BoqMenu({ onHistory }: { onHistory: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="More BoQ actions"
        className={menuTrigger}
        onPointerEnter={preloadImportHistory}
      >
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuItem onSelect={onHistory} className="max-md:min-h-11">
          <HistoryIcon aria-hidden />
          {COSTS_COPY.importHistory}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
