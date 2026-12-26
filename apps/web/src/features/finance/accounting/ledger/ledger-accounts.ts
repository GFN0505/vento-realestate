import { ACCOUNT_CLASS_LABELS, ACCOUNT_CLASSES, type AccountRow } from '@vento/shared'
import type { ComboboxGroup } from '@vento/ui/components/combobox'
import { client, orpc } from '@/lib/orpc'

/*
 * The account ledger's accounts (plan §7): every account of the chart, archived too (history stays
 * readable), as the company sees it. The API serves 100 a page, so every page is read; under the
 * chart's key, so a change to the chart refreshes the picker.
 */

const PAGE = 100

export type LedgerAccountOption = Pick<
  AccountRow,
  'id' | 'code' | 'name' | 'class' | 'archived' | 'bankAccount' | 'roles' | 'currency'
> & { off: boolean }

async function readAccounts(entityId: string): Promise<LedgerAccountOption[]> {
  const input = { page: 1, pageSize: PAGE, entityId, show: 'all' as const }
  const first = await client.accounting.chart.list(input)
  const pages = Math.ceil(first.total / PAGE)
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, i) =>
      client.accounting.chart.list({ ...input, page: i + 2 }),
    ),
  )
  return (
    [first, ...rest]
      .flatMap((list) => list.items)
      // Another company's bank account isn't in this company's books.
      .filter((a) => !a.bankAccount || a.bankAccount.entityId === entityId)
      .map((a) => ({
        id: a.id,
        code: a.code,
        name: a.name,
        class: a.class,
        archived: a.archived,
        bankAccount: a.bankAccount,
        roles: a.roles,
        currency: a.currency,
        off: a.off.includes(entityId),
      }))
  )
}

export function ledgerAccountsQuery(entityId: string) {
  return {
    queryKey: [...orpc.accounting.chart.key(), 'ledger-accounts', entityId] as const,
    queryFn: () => readAccounts(entityId),
    staleTime: 60_000,
    retry: 1,
  }
}

/** By class in the chart's order; archived and switched-off accounts say so. */
export function ledgerAccountGroups(accounts: readonly LedgerAccountOption[]): ComboboxGroup[] {
  return ACCOUNT_CLASSES.map((c) => ({
    label: ACCOUNT_CLASS_LABELS[c],
    options: accounts
      .filter((a) => a.class === c)
      .map((a) => ({
        value: a.id,
        label: `${a.code} ${a.name}`,
        detail: a.archived
          ? 'Archived'
          : a.off
            ? 'Off'
            : a.currency && a.currency !== 'NGN'
              ? a.currency
              : undefined,
      })),
  })).filter((g) => g.options.length > 0)
}
