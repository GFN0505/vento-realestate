import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { StatementRow } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { EmptyState } from '@vento/ui/components/empty-state'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { toastApiError } from '@vento/ui/lib/api-errors'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button, buttonVariants } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ChevronRightIcon, FileSpreadsheetIcon, FileUpIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { LoadError } from '@/features/contacts/contacts-states'
import { client } from '@/lib/orpc'
import { preloadStatementPage } from './statement-doors'
import { refreshStatements, statementListQuery } from './statement-queries'
import { importedAtText, periodText, STATEMENT_COPY } from './statement-words'

type Props = {
  /** The bank account whose statements are open, or undefined (closed). */
  account: { id: string; label: string } | undefined
  canImport: boolean
  onClose: () => void
}

/** "42 lines · Aisha Bello · 28 Dec 2026" (what is left to match is the chip). */
const meta = (s: StatementRow) =>
  [`${s.lines} ${s.lines === 1 ? 'line' : 'lines'}`, s.importedBy, importedAtText(s.importedAt)]
    .filter(Boolean)
    .join(' · ')

/**
 * A bank account's statements (`?statements=<account>` on Bank accounts; `pattern`, the import
 * history sheet), newest first: the period, what's left to match, who imported it, and **Undo**
 * while it's allowed (7 days, nothing matched). Each opens its matching page.
 */
export function StatementsSheet({ account, canImport, onClose }: Props) {
  const queryClient = useQueryClient()
  const height = useVisualViewportHeight(account !== undefined)
  const list = useQuery({
    ...statementListQuery(account?.id ?? ''),
    enabled: account !== undefined,
  })
  const [undoing, setUndoing] = useState<StatementRow | null>(null)
  const last = useRef(account?.id)
  if (account) last.current = account.id
  const rows = list.data?.items ?? []
  async function undo(s: StatementRow) {
    try {
      await client.statements.undo({ statementId: s.id })
      toast.success(STATEMENT_COPY.undone)
      await refreshStatements(queryClient)
    } catch (caught) {
      toastApiError(caught)
    } finally {
      setUndoing(null)
    }
  }
  return (
    <Sheet open={account !== undefined} onOpenChange={(o) => !o && onClose()}>
      <SheetFrame
        height={height}
        // Opened from the account's ⋯ (a menu item, gone by then): focus goes back to it.
        onCloseAutoFocus={(event) => {
          const menu = document.querySelector<HTMLElement>(`[data-account-menu="${last.current}"]`)
          if (!menu) return
          event.preventDefault()
          menu.focus()
        }}
        title={account ? STATEMENT_COPY.statementsTitle(account.label) : STATEMENT_COPY.sheetsLabel}
        footer={
          canImport && account ? (
            <Link
              to="/finance/bank-accounts/import"
              search={(prev) => ({ entity: prev.entity, account: account.id })}
              className={buttonVariants({ className: 'max-md:h-11' })}
            >
              <FileUpIcon aria-hidden />
              {STATEMENT_COPY.importTitle}
            </Link>
          ) : undefined
        }
      >
        {list.isError && !list.data ? (
          <LoadError
            message={STATEMENT_COPY.statementsError}
            retrying={list.isFetching}
            onRetry={() => void list.refetch()}
          />
        ) : !list.data ? (
          <div aria-hidden className="flex flex-col gap-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-14 w-full rounded-[10px]" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState icon={FileSpreadsheetIcon} className="py-10 sm:py-12">
            {STATEMENT_COPY.statementsEmpty}
          </EmptyState>
        ) : (
          <ul className="flex flex-col divide-y rounded-[10px] border">
            {rows.map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-3.5 py-3">
                <Link
                  to="/finance/bank-accounts/statements/$statementId"
                  params={{ statementId: s.id }}
                  search={(prev) => ({ entity: prev.entity })}
                  onPointerEnter={preloadStatementPage}
                  onFocus={preloadStatementPage}
                  className="flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-sm outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="flex items-center gap-2">
                    <span className="font-semibold text-sm tabular-nums">
                      {periodText(s.periodFrom, s.periodTo)}
                    </span>
                    <StatusBadge tone={s.toMatch > 0 ? 'amber' : 'emerald'}>
                      {s.toMatch > 0 ? `${s.toMatch} to match` : 'Matched'}
                    </StatusBadge>
                  </span>
                  <span className="truncate text-muted-foreground text-xs tabular-nums">
                    {meta(s)}
                  </span>
                </Link>
                <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                {s.canUndo && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setUndoing(s)}
                    className="max-md:h-11"
                  >
                    Undo
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        <ConfirmDialog
          open={undoing !== null}
          onOpenChange={(o) => !o && setUndoing(null)}
          title={STATEMENT_COPY.undoTitle}
          confirmLabel={STATEMENT_COPY.undo}
          destructive
          onConfirm={() => undoing && void undo(undoing)}
        >
          {STATEMENT_COPY.undoBody}
        </ConfirmDialog>
      </SheetFrame>
    </Sheet>
  )
}
