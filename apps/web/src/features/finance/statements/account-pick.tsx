import { useNavigate } from '@tanstack/react-router'
import { type CollectionAccountRow, collectionAccountLabel } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { ChevronRightIcon, LandmarkIcon } from 'lucide-react'
import { STATEMENT_COPY } from './statement-words'

/**
 * ⌘K **Import statement** with no account: the company's live bank accounts, one tap each. Opens
 * the import on that account, so Back returns here.
 */
export function AccountPick({ accounts }: { accounts: readonly CollectionAccountRow[] }) {
  const navigate = useNavigate()
  if (accounts.length === 0) {
    return <EmptyState icon={LandmarkIcon}>{STATEMENT_COPY.noAccounts}</EmptyState>
  }
  return (
    <section aria-labelledby="pick-account" className="flex flex-col gap-2">
      <h2 id="pick-account" className="font-heading font-semibold text-lg">
        Which account is this statement for?
      </h2>
      <ul className="divide-y overflow-hidden rounded-[10px] border bg-card">
        {accounts.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              onClick={() =>
                void navigate({
                  to: '/finance/bank-accounts/import',
                  search: (prev) => ({
                    entity: (prev as { entity?: string }).entity,
                    account: a.id,
                  }),
                })
              }
              className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-semibold text-sm">
                  {collectionAccountLabel(a)}{' '}
                  <span className="font-normal text-muted-foreground">· {a.currency}</span>
                </span>
                <span className="truncate text-muted-foreground text-xs">{a.entityName}</span>
              </span>
              <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
