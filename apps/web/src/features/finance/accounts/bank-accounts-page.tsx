import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { type CollectionAccountRow, collectionAccountLabel } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { PageHeader } from '@vento/ui/components/page-header'
import { uuidParam } from '@vento/ui/lib/search-params'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { LandmarkIcon, PlusIcon } from 'lucide-react'
import { LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { ReadOnlyNote } from '@/features/settings/read-only-note'
import { usePageTitle } from '@/features/shell/use-page-title'
import { useOverlayHistory } from '@/lib/overlay-history'
import { can } from '@/lib/permissions'
import { canEditBooks, canOpenAccounting } from '../accounting/accounting-nav'
import { ACCOUNTS_COPY } from '../finance-words'
import { AccountStatementLine, useLatestStatements } from '../statements/account-statement-line'
import { importsStatements } from '../statements/statement-access'
import { StatementsSheet } from '../statements/statements-sheet'
import { RestoreAskSheet } from './account-approval'
import { useBalances } from './account-balances'
import { AccountGroups } from './account-groups'
import { AccountMenu } from './account-menu'
import { AccountSheet } from './account-sheet'
import { accountsInput, accountsQuery } from './accounts-queries'
import { type AccountsSearch, validateAccountsSearch } from './accounts-search'
import { useAccountActions } from './use-account-actions'

const route = getRouteApi('/_app/_shell/finance/bank-accounts')

/**
 * Finance → Bank accounts (board Finance, accounts part; J-FIN-09 step 3): each company's
 * accounts buyers pay into. Finance edit adds, edits and archives (with Undo); Finance view reads.
 */
export function BankAccountsPage() {
  usePageTitle(ACCOUNTS_COPY.title, { module: 'finance' })
  const raw = route.useSearch() as Record<string, unknown> & { entity?: string }
  const search = validateAccountsSearch(raw)
  const entityId = uuidParam(raw.entity)
  const navigate = route.useNavigate()
  const overlay = useOverlayHistory()
  const access = useEffectiveAccess()
  const canEdit = can(access.permissions, 'finance', 'edit')
  const ledger = canOpenAccounting(access)
  const list = useQuery(
    accountsQuery(accountsInput({ archived: search.archived, entity: entityId })),
  )
  const actions = useAccountActions()
  const data = list.data
  const go = (patch: Partial<AccountsSearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })
  const open = (a: CollectionAccountRow | 'new') =>
    overlay.opened(go({ account: a === 'new' ? 'new' : a.id }))
  const close = () => overlay.close(() => void go({ account: undefined }, true))
  const target = !canEdit
    ? undefined
    : search.account === 'new'
      ? 'new'
      : data?.items.find((a) => a.id === search.account && !a.archived)
  const rows = data?.items ?? []
  const balances = useBalances(rows)
  const archived = search.archived === 1
  // Finance slice 14: each bank account's latest statement, and its statements' sheet.
  const latest = useLatestStatements(entityId)
  const canImport = importsStatements(access)
  const statementsOf = rows.find((a) => a.id === search.statements && a.kind === 'bank')
  const openStatements = (a: CollectionAccountRow) => overlay.opened(go({ statements: a.id }))

  return (
    <div className={cn('flex flex-col gap-5', canEdit && 'pb-20 md:pb-0')}>
      <PageHeader
        title={ACCOUNTS_COPY.title}
        description={ACCOUNTS_COPY.description}
        actions={canEdit && <AddButton onClick={() => open('new')} className="max-md:hidden" />}
      />
      {!canEdit && <ReadOnlyNote>{ACCOUNTS_COPY.readOnly}</ReadOnlyNote>}
      <FilterChips
        label="Status"
        chips={[
          { value: 'live', label: 'In use' },
          { value: 'archived', label: 'Archived' },
        ]}
        value={archived ? 'archived' : 'live'}
        onChange={(v) => void go({ archived: v === 'archived' ? 1 : undefined }, true)}
      />
      <div
        aria-busy={list.isFetching || undefined}
        className={cn('transition-opacity duration-150', list.isPlaceholderData && 'opacity-60')}
      >
        {list.isError && !data ? (
          <LoadError
            message={ACCOUNTS_COPY.loadError}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : !data ? (
          <div aria-hidden className="flex flex-col gap-4">
            <Skeleton className="h-40 w-full rounded-[10px]" />
            <Skeleton className="h-28 w-full rounded-[10px]" />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={LandmarkIcon}
            action={!archived && canEdit && <AddButton onClick={() => open('new')} />}
          >
            {archived ? ACCOUNTS_COPY.archivedEmpty : ACCOUNTS_COPY.empty}
          </EmptyState>
        ) : (
          <AccountGroups
            rows={rows}
            balances={balances}
            canStartBooks={canEditBooks(access)}
            onOpen={canEdit ? open : null}
            // A gateway (Paystack's balance, slice 11) has no Edit or Archive: Paystack keeps it.
            statement={(a) =>
              latest.on ? <AccountStatementLine latest={latest.of(a.id)} /> : null
            }
            menu={(a) =>
              ledger || (canEdit && a.kind !== 'gateway') || (latest.on && a.kind === 'bank') ? (
                <AccountMenu
                  account={a}
                  actions={canEdit && a.kind !== 'gateway' ? actions : null}
                  onEdit={() => open(a)}
                  ledger={ledger}
                  statements={latest.on ? { canImport, onOpen: () => openStatements(a) } : null}
                />
              ) : null
            }
          />
        )}
      </div>
      {canEdit && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-2 md:hidden">
          <AddButton onClick={() => open('new')} className="w-full shadow-lg" />
        </div>
      )}
      <AccountSheet target={target} entityId={entityId} onClose={close} />
      {/* B7: restoring an account that was shown asks the Owner, with Why?. */}
      <RestoreAskSheet actions={actions} />
      <StatementsSheet
        account={
          statementsOf
            ? { id: statementsOf.id, label: collectionAccountLabel(statementsOf) }
            : undefined
        }
        canImport={canImport}
        onClose={() => overlay.close(() => void go({ statements: undefined }, true))}
      />
    </div>
  )
}

function AddButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <Button onClick={onClick} className={cn('max-md:h-11', className)}>
      <PlusIcon aria-hidden />
      {ACCOUNTS_COPY.add}
    </Button>
  )
}
