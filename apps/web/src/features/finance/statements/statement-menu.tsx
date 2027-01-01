import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { StatementDetail } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { EllipsisIcon, RefreshCwIcon, Undo2Icon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { refreshStatements } from './statement-queries'
import { STATEMENT_COPY } from './statement-words'

const trigger =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-md border bg-card text-muted-foreground outline-hidden transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted md:size-9'

/**
 * ⋯ on a statement (plan §7): **Check again** runs the exact rules again on its unmatched lines
 * (a receipt recorded elsewhere, settlements read since); **Undo import** removes it within 7
 * days while nothing on it is matched.
 */
export function StatementMenu({ detail }: { detail: StatementDetail }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [undoing, setUndoing] = useState(false)
  // The dialog opens from a menu item that's gone by then: Cancel goes back to ⋯.
  const menuRef = useRef<HTMLButtonElement>(null)
  const s = detail.statement
  const offline = () => {
    if (connection.isOnline()) return false
    toast.error(STATEMENT_COPY.offline)
    return true
  }

  async function recheck() {
    if (offline()) return
    try {
      const out = await client.statements.recheck({ statementId: s.id })
      await refreshStatements(queryClient)
      toast.success(STATEMENT_COPY.checked(out.changed))
    } catch (caught) {
      toastApiError(caught)
    }
  }

  async function undo() {
    if (offline()) return
    try {
      await client.statements.undo({ statementId: s.id })
      setUndoing(false)
      toast.success(STATEMENT_COPY.undone)
      await navigate({ to: '/finance/bank-accounts', search: { entity: s.account.company.id } })
      await refreshStatements(queryClient)
    } catch (caught) {
      setUndoing(false)
      toastApiError(caught)
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          ref={menuRef}
          aria-label={STATEMENT_COPY.moreActions}
          className={trigger}
        >
          <EllipsisIcon aria-hidden className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-44">
          <DropdownMenuItem onSelect={() => void recheck()}>
            <RefreshCwIcon aria-hidden />
            {STATEMENT_COPY.checkAgain}
          </DropdownMenuItem>
          {s.canUndo && (
            <DropdownMenuItem onSelect={() => setUndoing(true)}>
              <Undo2Icon aria-hidden />
              {STATEMENT_COPY.undo}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        returnFocus={menuRef}
        open={undoing}
        onOpenChange={setUndoing}
        title={STATEMENT_COPY.undoTitle}
        confirmLabel={STATEMENT_COPY.undo}
        destructive
        onConfirm={undo}
      >
        {STATEMENT_COPY.undoBody}
      </ConfirmDialog>
    </>
  )
}
