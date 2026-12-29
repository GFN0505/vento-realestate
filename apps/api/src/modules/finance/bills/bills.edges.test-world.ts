import type { BillInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { settle } from '@/modules/ledger/ledger.test-world'
import type { TestUser } from '@/test/factories'
import { approveAs, REASON, type rulesWorld } from './bills.approve.test-world'

// Helpers for the tester's edge cases on slice 8 PR 2 (on top of the builder's bills world).

export type RulesWorld = Awaited<ReturnType<typeof rulesWorld>>

/** A bill made (by Tunde) and sent, waiting for approval. */
export async function waiting(w: RulesWorld, input: BillInput = w.poBill()) {
  const file = await w.invoiceFile()
  const made = await w.client().finance.bills.create({ ...input, invoiceFileId: file.id })
  const sent = await w
    .client()
    .finance.bills.send({ id: made.id, version: made.version, reason: REASON })
  return { id: made.id, version: sent.bill.version, requestId: sent.bill.waiting?.requestId ?? '' }
}

export async function approve(w: RulesWorld, tx: DbOrTx, requestId: string, by?: TestUser) {
  await approveAs(await w.ctx(by ?? w.org.owner), requestId)
  await settle(tx)
}

/** The bill's entry as [account, debit, credit], in line order. */
export async function posting(tx: DbOrTx, orgId: string, billId: string, event = 'recorded') {
  const r = await tx.execute<{ code: string; debit: string; credit: string; contact: string }>(sql`
    select a.code, l.debit::text, l.credit::text, l.contact_id as contact from journal_entries e
    join journal_lines l on l.organization_id = e.organization_id and l.entry_id = e.id
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where e.organization_id = ${orgId} and e.source_id = ${billId} and e.event = ${event}
    order by l.position`)
  return r.rows
}

export const rows = (p: Awaited<ReturnType<typeof posting>>) =>
  p.map((l) => [l.code, l.debit, l.credit])

/** Debit less credit per company over the whole ledger; every one must be nil. */
export async function companyBalances(tx: DbOrTx, orgId: string) {
  const r = await tx.execute<{ net: string }>(sql`
    select (sum(l.debit) - sum(l.credit))::text as net from journal_entries e
    join journal_lines l on l.organization_id = e.organization_id and l.entry_id = e.id
    where e.organization_id = ${orgId} group by e.entity_id`)
  return r.rows.map((x) => x.net)
}

export async function auditActions(tx: DbOrTx, orgId: string, targetId: string) {
  const r = await tx.execute<{ action: string }>(sql`
    select action from audit_events where organization_id = ${orgId} and target_id = ${targetId}`)
  return r.rows.map((x) => x.action)
}
