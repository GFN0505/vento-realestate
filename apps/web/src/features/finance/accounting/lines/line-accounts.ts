import {
  ACCOUNT_CLASS_LABELS,
  ACCOUNT_CLASSES,
  type AccountClass,
  type AccountRow,
  type Currency,
} from '@vento/shared'
import { client, orpc } from '@/lib/orpc'

/*
 * The accounts a typed line can use in a company (slice 3 plan §8, Q5; slice 5 plan §5, Q2):
 * active, on in the company (a bank account's own only in its company), and never one that needs
 * a sale, buyer or phase, which opening balances and manual journals can't carry. Control accounts
 * (and their children) only on a manual journal by someone with Accounting approve, who then
 * gives a reason. The server checks all of it again.
 */

/** Dimensions a typed line can carry; an account needing any other is ruled out here. */
const CARRIED = new Set(['project', 'counterparty_entity', 'bank_account'])

export type LineAccount = {
  id: string
  code: string
  name: string
  class: AccountClass
  /** A foreign bank account's own: its amount is typed in this currency, with the rate. */
  currency: Currency | null
  needsProject: boolean
  /** Due from / due to related companies: the other company is asked for. */
  intercompany: boolean
  /** Posted by Vento Real Estate (its own flag or its parent's): a manual line needs a reason. */
  control: boolean
}

export function lineAccount(a: AccountRow): LineAccount {
  return {
    id: a.id,
    code: a.code,
    name: a.name,
    class: a.class,
    currency: a.currency && a.currency !== 'NGN' ? a.currency : null,
    needsProject: a.requiredDimensions.includes('project'),
    intercompany: a.subtype === 'intercompany_receivable' || a.subtype === 'intercompany_payable',
    control: a.isControl || a.underControl,
  }
}

/**
 * `control`: a manual journal by someone with Accounting approve may use control accounts.
 * `openings`: opening balances also type Paystack's unsettled balance on the company's own
 * Paystack clearing child (Finance slice 13 Q1), though it sits under a control account.
 */
export function typeable(
  a: AccountRow,
  entityId: string,
  control = false,
  openings = false,
): boolean {
  const gateway = openings && a.bankAccount?.gateway === true && a.bankAccount.entityId === entityId
  // Children of a control account are posted by Vento Real Estate the same way.
  if (!control && !gateway && (a.isControl || a.underControl)) return false
  if (a.archived || a.off.includes(entityId)) return false
  if (a.bankAccount && a.bankAccount.entityId !== entityId) return false
  return a.requiredDimensions.every((d) => CARRIED.has(d))
}

/** The picker's groups: by class, "1150-01 Access Bank ··7890" with its currency beside. */
export function accountGroups(accounts: readonly LineAccount[]) {
  return byClass(accounts).map((g) => ({
    label: g.label,
    options: g.accounts.map((a) => ({
      value: a.id,
      label: `${a.code} ${a.name}`,
      detail: a.currency ?? undefined,
    })),
  }))
}

/** By class, in the chart's order, for the account picker's groups. */
export function byClass(accounts: readonly LineAccount[]) {
  return ACCOUNT_CLASSES.map((c) => ({
    label: ACCOUNT_CLASS_LABELS[c],
    accounts: accounts.filter((a) => a.class === c),
  })).filter((g) => g.accounts.length > 0)
}

const PAGE = 100

async function readAccounts(
  entityId: string,
  control: boolean,
  openings: boolean,
): Promise<LineAccount[]> {
  const input = { page: 1, pageSize: PAGE, entityId, show: 'active' as const }
  const first = await client.accounting.chart.list(input)
  const pages = Math.ceil(first.total / PAGE)
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, i) =>
      client.accounting.chart.list({ ...input, page: i + 2 }),
    ),
  )
  return typeableIn(
    [first, ...rest].flatMap((list) => list.items),
    entityId,
    control,
    openings,
  )
}

/**
 * The typeable accounts of a chart, without a bank parent (1100, 1150) that has bank accounts
 * under it: money moves on the bank account's own, and the server refuses the parent too.
 */
export function typeableIn(
  items: readonly AccountRow[],
  entityId: string,
  control = false,
  openings = false,
): LineAccount[] {
  const bankParents = new Set(
    items.filter((a) => a.bankAccount && a.parentId).map((a) => a.parentId),
  )
  return items
    .filter((a) => !bankParents.has(a.id) && typeable(a, entityId, control, openings))
    .map(lineAccount)
}

/**
 * Under the chart's key, so a change to the chart refreshes the picker too. `openings`: the
 * opening-balance line form's picker, which also offers the Paystack clearing child.
 */
export function lineAccountsQuery(entityId: string, control = false, openings = false) {
  return {
    queryKey: [
      ...orpc.accounting.chart.key(),
      control ? 'control-lines' : openings ? 'opening-lines' : 'lines',
      entityId,
    ] as const,
    queryFn: () => readAccounts(entityId, control, openings),
    staleTime: 60_000,
    retry: 1,
  }
}
