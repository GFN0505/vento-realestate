import { gatewayAccountName } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { actorOf } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { collectionAccounts } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import { addBankChildren } from '@/modules/ledger/seam'

// The company's gateway account (decisions 0061, 0087): its Paystack balance, NGN, no number,
// never on letters or in a picker. One per Paystack account: a key change on the same account
// keeps it, a different account gets a new one. Created by the Connect approval as the maker; if
// the organization's chart exists the gateway gets its ledger account under 1180 at once
// (otherwise the chart's setup adds it, as for any bank account).

/** A new gateway for the company, with its ledger child when the chart exists. Returns its id. */
export async function createGateway(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'user'>,
  company: { id: string; name: string },
): Promise<string> {
  const accountName = gatewayAccountName(company.name)
  const [made] = await tx
    .insert(collectionAccounts)
    .values({
      organizationId: ctx.organizationId,
      entityId: company.id,
      kind: 'gateway',
      bankCode: null,
      bankName: 'Paystack',
      accountName,
      accountNumber: null,
      currency: 'NGN',
      showOnLetters: false,
      createdByUserId: ctx.user.id,
    })
    .returning({ id: collectionAccounts.id })
  if (!made) throw new Error('gateway account insert returned nothing')
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'finance.collection_account.created',
    actor: actorOf(ctx),
    target: { type: 'collection_account', id: made.id, label: accountName },
    after: { bank: 'Paystack', currency: 'NGN', showOnLetters: false },
    metadata: { entityId: company.id, gateway: true },
  })
  await addLedgerChild(tx, ctx)
  return made.id
}

/** The gateway's ledger account (1180-01 …), only once the organization has a chart. */
async function addLedgerChild(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'user'>,
): Promise<void> {
  const chart = await tx.execute<{ has: boolean }>(sql`
    select exists (select 1 from ledger_charts where organization_id = ${ctx.organizationId}) as has`)
  if (!chart.rows[0]?.has) return
  await addBankChildren(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.user.id,
    name: ctx.user.name,
  })
}
