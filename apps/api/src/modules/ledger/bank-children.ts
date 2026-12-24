import { accountTail, BANK_PARENT_ROLE } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { ledgerAccountCompanies, ledgerAccounts } from '@/db/schema'
import { recordAudits } from '@/modules/audit/audit.service'
import type { LedgerActor } from './chart-setup'

// Every company bank account gets its own ledger account (decision 0059), parented by currency,
// never by Show on letters: NGN under the `bank_ngn` role's account (1100-01, 1100-02 …),
// foreign under `bank_foreign`'s (1150-01 …, revalued, in the account's currency). Archived bank
// accounts too, since they may hold receipts. The child is on only in its own company.

type MissingBank = {
  id: string
  entity_id: string
  bank_name: string
  account_number: string
  currency: string
}
type Parent = { id: string; code: string; role: string; last_suffix: number | null }

const NAME_MAX = 80

/** "Wema Bank ··6789", cut to fit the chart's 80 characters. */
function childName(bankName: string, accountNumber: string): string {
  const tail = ` ${accountTail(accountNumber)}`
  return `${bankName.slice(0, NAME_MAX - tail.length).trimEnd()}${tail}`
}

/** "1100-01"; three digits from the hundredth child on (the code check allows up to 999). */
const childCode = (parentCode: string, n: number) => `${parentCode}-${String(n).padStart(2, '0')}`

async function missingBanks(tx: DbOrTx, organizationId: string): Promise<MissingBank[]> {
  const result = await tx.execute<MissingBank>(sql`
    select ca.id, ca.entity_id, ca.bank_name, ca.account_number, ca.currency
    from collection_accounts ca
    join entities e on e.organization_id = ca.organization_id and e.id = ca.entity_id
    where ca.organization_id = ${organizationId} and e.archived_at is null
      and not exists (select 1 from ledger_accounts a
        where a.organization_id = ca.organization_id and a.collection_account_id = ca.id)
    order by ca.created_at, ca.id
  `)
  return result.rows
}

/** The two parents, with the highest child number each already has. */
async function parents(tx: DbOrTx, organizationId: string): Promise<Map<string, Parent>> {
  const result = await tx.execute<Parent>(sql`
    select a.id, a.code, r.role::text as role,
      (select max(split_part(c.code, '-', 2)::int) from ledger_accounts c
        where c.organization_id = a.organization_id and c.parent_id = a.id
          and c.code like '%-%') as last_suffix
    from ledger_posting_roles r
    join ledger_accounts a on a.organization_id = r.organization_id and a.id = r.account_id
    where r.organization_id = ${organizationId}
      and r.role::text in (${BANK_PARENT_ROLE.ngn}, ${BANK_PARENT_ROLE.foreign})
  `)
  return new Map(result.rows.map((p) => [p.role, p]))
}

/** Adds the missing children; returns how many. Serialised on the chart row. */
export async function addBankChildren(tx: DbOrTx, actor: LedgerActor): Promise<number> {
  const { organizationId } = actor
  await tx.execute(
    sql`select 1 from ledger_charts where organization_id = ${organizationId} for update`,
  )
  const banks = await missingBanks(tx, organizationId)
  if (banks.length === 0) return 0
  const byRole = await parents(tx, organizationId)
  const next = new Map<string, number>()
  const rows = banks.map((b) => {
    const foreign = b.currency !== 'NGN'
    const parent = byRole.get(foreign ? BANK_PARENT_ROLE.foreign : BANK_PARENT_ROLE.ngn)
    if (!parent) throw new Error('The chart has no bank parent account mapped')
    const n = (next.get(parent.id) ?? Number(parent.last_suffix ?? 0)) + 1
    next.set(parent.id, n)
    return {
      organizationId,
      code: childCode(parent.code, n),
      name: childName(b.bank_name, b.account_number),
      class: 'asset' as const,
      subtype: 'bank' as const,
      parentId: parent.id,
      revalues: foreign,
      currency: foreign ? b.currency : null,
      requiredDimensions: ['bank_account' as const],
      entityId: b.entity_id,
      collectionAccountId: b.id,
      createdByUserId: actor.userId,
    }
  })
  const children = await tx.insert(ledgerAccounts).values(rows).returning({
    id: ledgerAccounts.id,
    code: ledgerAccounts.code,
    name: ledgerAccounts.name,
    entityId: ledgerAccounts.entityId,
    collectionAccountId: ledgerAccounts.collectionAccountId,
  })
  await tx
    .insert(ledgerAccountCompanies)
    .values(children.map((c) => ({ organizationId, entityId: c.entityId ?? '', accountId: c.id })))
  await recordAudits(
    tx,
    children.map((c) => ({
      organizationId,
      action: 'finance.account.created' as const,
      actor: { userId: actor.userId, name: actor.name },
      target: { type: 'ledger_account', id: c.id, label: `${c.code} ${c.name}` },
      // The code is in the label: redact drops any key named like "code".
      metadata: { bankAccount: true, entityId: c.entityId },
    })),
  )
  return children.length
}
