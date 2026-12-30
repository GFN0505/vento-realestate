import { accountTail, BANK_PARENT_ROLE, type CollectionAccountKind } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { ledgerAccountCompanies, ledgerAccounts } from '@/db/schema'
import { recordAudits } from '@/modules/audit/audit.service'
import type { LedgerActor } from './chart-setup'

// Every company bank account gets its own ledger account (decision 0059), parented by currency,
// never by Show on letters: NGN under the `bank_ngn` role's account (1100-01, 1100-02 …),
// foreign under `bank_foreign`'s (1150-01 …, revalued, in the account's currency). Archived bank
// accounts too, since they may hold receipts. The child is on only in its own company.
// Finance slice 11 (decision 0061): a Paystack gateway's child sits under the
// `paystack_clearing` role's account (1180-01 …), is a control account (only Paystack's own
// postings reach it) and carries the gateway's name.

type MissingBank = {
  id: string
  entity_id: string
  kind: CollectionAccountKind
  bank_name: string
  account_name: string
  account_number: string | null
  currency: string
}
type Parent = {
  id: string
  code: string
  role: string
  subtype: 'bank' | 'clearing'
  last_suffix: number | null
}

const NAME_MAX = 80

/** "Wema Bank ··6789", or a gateway's "Paystack · Victoria Gardens Dev. Ltd", in 80 characters. */
function childName(b: MissingBank): string {
  if (b.kind === 'gateway' || b.account_number === null) {
    return b.account_name.slice(0, NAME_MAX).trimEnd()
  }
  const tail = ` ${accountTail(b.account_number)}`
  return `${b.bank_name.slice(0, NAME_MAX - tail.length).trimEnd()}${tail}`
}

/** The role whose account parents this bank account's child. */
function parentRole(b: MissingBank): string {
  if (b.kind === 'gateway') return BANK_PARENT_ROLE.gateway
  return b.currency !== 'NGN' ? BANK_PARENT_ROLE.foreign : BANK_PARENT_ROLE.ngn
}

/** "1100-01"; three digits from the hundredth child on (the code check allows up to 999). */
const childCode = (parentCode: string, n: number) => `${parentCode}-${String(n).padStart(2, '0')}`

async function missingBanks(tx: DbOrTx, organizationId: string): Promise<MissingBank[]> {
  const result = await tx.execute<MissingBank>(sql`
    select ca.id, ca.entity_id, ca.kind::text as kind, ca.bank_name, ca.account_name,
      ca.account_number, ca.currency
    from collection_accounts ca
    join entities e on e.organization_id = ca.organization_id and e.id = ca.entity_id
    where ca.organization_id = ${organizationId} and e.archived_at is null
      and not exists (select 1 from ledger_accounts a
        where a.organization_id = ca.organization_id and a.collection_account_id = ca.id)
    order by ca.created_at, ca.id
  `)
  return result.rows
}

/** The three parents, with the highest child number each already has. */
async function parents(tx: DbOrTx, organizationId: string): Promise<Map<string, Parent>> {
  const result = await tx.execute<Parent>(sql`
    select a.id, a.code, r.role::text as role, a.subtype::text as subtype,
      (select max(split_part(c.code, '-', 2)::int) from ledger_accounts c
        where c.organization_id = a.organization_id and c.parent_id = a.id
          and c.code like '%-%') as last_suffix
    from ledger_posting_roles r
    join ledger_accounts a on a.organization_id = r.organization_id and a.id = r.account_id
    where r.organization_id = ${organizationId}
      and r.role::text in (${BANK_PARENT_ROLE.ngn}, ${BANK_PARENT_ROLE.foreign},
        ${BANK_PARENT_ROLE.gateway})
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
    const gateway = b.kind === 'gateway'
    const parent = byRole.get(parentRole(b))
    if (!parent) throw new Error('The chart has no bank parent account mapped')
    const n = (next.get(parent.id) ?? Number(parent.last_suffix ?? 0)) + 1
    next.set(parent.id, n)
    return {
      organizationId,
      code: childCode(parent.code, n),
      name: childName(b),
      class: 'asset' as const,
      // A gateway's money is in transit to the bank (clearing), whatever its parent says.
      subtype: gateway ? ('clearing' as const) : ('bank' as const),
      parentId: parent.id,
      isControl: gateway,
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
