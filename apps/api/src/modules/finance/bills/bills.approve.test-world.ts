import { sql } from 'drizzle-orm'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import type { DbOrTx } from '@/db/client'
import type { Mailer } from '@/email/mailer'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { settle } from '@/modules/ledger/ledger.test-world'
import { post } from '@/modules/ledger/seam'
import { type BillsWorld, billsWorld } from './bills.test-world'

// Helpers for the send, approval and void tests (Finance slice 8 PR 2): the bills world with the
// default approval rules and its two deliveries posted to 2120, a bill sent and approved, and
// reads of a bill's entry and of 2120 for BUA and the project.

export const REASON = 'Cement for the Block A slab, delivered and checked.'
export const noMail = { send: async () => undefined } as unknown as Mailer

export const approveAs = (ctx: Parameters<typeof decide>[0], requestId: string) =>
  decide(ctx, { requestId, decision: 'approve' }, approvalPlugins())

type Line = { code: string; debit: string; credit: string; contact: string | null }

export async function entryLines(tx: DbOrTx, orgId: string, billId: string, event = 'recorded') {
  const result = await tx.execute<
    Line & { entry_date: string; number: number; description: string }
  >(sql`
    select a.code, l.debit::text, l.credit::text, l.contact_id as contact,
      e.entry_date::text, e.number, e.description
    from journal_entries e
    join journal_lines l on l.organization_id = e.organization_id and l.entry_id = e.id
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where e.organization_id = ${orgId} and e.source_type = 'vendor_bill'
      and e.source_id = ${billId} and e.event = ${event}
    order by l.position`)
  return result.rows
}

/** 2120 credit less debit for the vendor and project, all dates. */
export async function grniFor(tx: DbOrTx, w: BillsWorld) {
  const result = await tx.execute<{ net: string | null }>(sql`
    select (sum(l.credit) - sum(l.debit))::text as net from journal_lines l
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where l.organization_id = ${w.org.id} and a.code = '2120' and l.contact_id = ${w.bua.id}
      and l.project_id = ${w.project.id}`)
  return result.rows[0]?.net ?? '0.00'
}

/** A bill made by Tunde, sent for approval, and approved by the owner. */
export async function sentAndApproved(
  w: BillsWorld,
  tx: DbOrTx,
  input = w.poBill(),
): Promise<{ id: string; requestId: string }> {
  const file = await w.invoiceFile()
  const made = await w.client().finance.bills.create({ ...input, invoiceFileId: file.id })
  const sent = await w
    .client()
    .finance.bills.send({ id: made.id, version: made.version, reason: REASON })
  const requestId = sent.bill.waiting?.requestId
  if (!requestId) throw new Error('not waiting')
  await approveAs(await w.ctx(w.org.owner), requestId)
  await settle(tx)
  return { id: made.id, requestId }
}

/** Posts the deliveries' 2120 entries, as receiving goods does. */
export async function postGrns(tx: DbOrTx, w: BillsWorld, ids: readonly string[]) {
  for (const id of ids) {
    await post(
      tx,
      { organizationId: w.org.id, userId: w.org.owner.id, name: 'Owner' },
      { source: 'grn', id, event: 'received' },
    )
  }
}

/** The bills world with the default approval rules and its two deliveries on 2120. */
export async function rulesWorld(tx: DbOrTx) {
  const w = await billsWorld(tx)
  await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
  await postGrns(tx, w, [w.grn1.id, w.grn2.id])
  return w
}

/**
 * For worlds committed for real (the race and perf tests): marks the organization's attached
 * files' incoming copies cleared in the same commit. The files sweep tests count every attached
 * file with an incoming copy left, across organizations, so a committed world must leave none.
 */
export async function settleCommittedFiles(tx: DbOrTx, organizationId: string) {
  await tx.execute(sql`update files set incoming_deleted_at = now()
    where organization_id = ${organizationId} and attached_at is not null
      and incoming_deleted_at is null`)
}

/**
 * Voids a bill as Tunde (decision 0082): a draft or waiting bill at once; an approved one through
 * its void request, approved by the owner (or `approver`). Returns the bill as it reads after.
 */
export async function voidAsTunde(
  w: BillsWorld,
  tx: DbOrTx,
  id: string,
  reason: string,
  approver = w.org.owner,
) {
  const row = await w.billRow(id)
  const out = await w.client().finance.bills.void({ id, version: row.version, reason })
  if (out.bill.voidWaiting) {
    await approveAs(await w.ctx(approver), out.bill.voidWaiting.requestId)
    await settle(tx)
  }
  return w.client().finance.bills.get({ id })
}
