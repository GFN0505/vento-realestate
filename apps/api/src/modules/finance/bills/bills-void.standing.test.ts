import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import { approveAs, entryLines, rulesWorld, sentAndApproved } from './bills.approve.test-world'
import type { BillsWorld } from './bills.test-world'

// Voiding an approved bill (decision 0082), what has to hold at the last approval besides the
// bill itself: the asker's standing (still a member, still in the company), the entry's accounts
// still usable, and what the bill and Bills show afterwards (a waiting void, a rejected or expired
// one, a cancelled one that says nothing). Also 0109's guard covering paying in full.

const T = { timeout: 120_000 }
const WHY = 'Recorded against the wrong PO.'

async function asked(w: BillsWorld, tx: DbOrTx) {
  const { id } = await sentAndApproved(w, tx)
  const { version } = await w.billRow(id)
  const out = await w.client().finance.bills.void({ id, version, reason: WHY })
  const requestId = out.bill.voidWaiting?.requestId
  if (!requestId) throw new Error('the void is not waiting')
  return { id, version, requestId }
}

/** Switches off, for the bill's company, the first account its entry names (past the guards). */
async function switchOffAnAccount(w: BillsWorld, tx: DbOrTx, billId: string) {
  const r = await tx.execute<{ code: string; name: string; id: string }>(sql`
    select a.id, a.code, a.name from posting_links p
    join journal_lines l on l.organization_id = p.organization_id and l.entry_id = p.entry_id
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where p.organization_id = ${w.org.id} and p.source_id = ${billId}
      and p.event::text = 'recorded'
    order by a.code limit 1`)
  const account = r.rows[0]
  if (!account) throw new Error('no entry')
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`update ledger_account_companies set switched_off_at = now(),
      switched_off_by_user_id = ${w.org.owner.id}
    where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}
      and account_id = ${account.id}`)
  await tx.execute(sql`set local session_replication_role = origin`)
  return `${account.code} ${account.name}`
}

const endedNote = async (w: BillsWorld, requestId: string) =>
  (await w.client(w.org.owner).approvals.get({ id: requestId })).endedNote

describe('the asker’s standing at the last approval', () => {
  it('asker narrowed to another company: stale in its own words, nothing posts', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id, version, requestId } = await asked(w, tx)
      await tx.execute(sql`insert into member_entity_limits (organization_id, member_id, entity_id)
        values (${w.org.id}, ${w.tunde.member.id}, ${w.parkview.id})`)
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'approval_stale' },
      })
      expect(await endedNote(w, requestId)).toBe(
        `You no longer have ${w.victoria.name}, so this void can't run. Ask someone who does.`,
      )
      expect(await w.billRow(id)).toMatchObject({ status: 'approved', version })
      expect(await entryLines(tx, w.org.id, id, 'voided')).toEqual([])
      const bill = await w.client(w.org.owner).finance.bills.get({ id })
      expect(bill.voidWaiting).toBeNull()
      expect(bill.voidEnded).toMatchObject({ kind: 'stale', by: null })
      expect(bill.history.at(-1)).toMatchObject({ kind: 'void_ended', ended: 'expired' })
    }),
  )

  it('asker removed: the request ends, the bill stays approved, History says so', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id, requestId } = await asked(w, tx)
      await w.client(w.org.owner).members.remove({ memberId: w.tunde.member.id })
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
      })
      expect((await w.billRow(id)).status).toBe('approved')
      expect(await entryLines(tx, w.org.id, id, 'voided')).toEqual([])
      const bill = await w.client(w.org.owner).finance.bills.get({ id })
      expect(bill.history.at(-1)).toMatchObject({
        kind: 'void_ended',
        by: 'System',
        ended: 'cancelled',
      })
      // A cancelled void (by its asker or as they left) leaves no note on the bill.
      expect(bill.voidEnded).toBeNull()
      expect(bill.can.void).toBe(true)
    }),
  )
})

describe('the entry’s accounts at the ask and at the last approval', () => {
  it('asking is refused while an account on the entry is switched off', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id } = await sentAndApproved(w, tx)
      const { version } = await w.billRow(id)
      const account = await switchOffAnAccount(w, tx, id)
      await expect(
        w.client().finance.bills.void({ id, version, reason: WHY }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'account_off' },
        message: `${account} is archived or switched off for ${w.victoria.name}, so BILL-0001's entry can't be reversed. Switch it back on, then ask again.`,
      })
      const r = await tx.execute(sql`select 1 from approval_requests
        where subject_id = ${id} and action_key = 'finance.bill.void'`)
      expect(r.rows).toEqual([])
    }),
  )

  it('switched off since the ask: the approval is stale, not a 500, and nothing posts', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id, requestId } = await asked(w, tx)
      const account = await switchOffAnAccount(w, tx, id)
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'approval_stale' },
      })
      expect(await endedNote(w, requestId)).toBe(
        `${account} is archived or switched off for ${w.victoria.name}, so BILL-0001's entry can't be reversed. Switch it back on, then ask again.`,
      )
      expect((await w.billRow(id)).status).toBe('approved')
      expect(await entryLines(tx, w.org.id, id, 'voided')).toEqual([])
      const r = await tx.execute<{ status: string }>(
        sql`select status::text from approval_requests where id = ${requestId}`,
      )
      expect(r.rows[0]?.status).toBe('expired')
    }),
  )

  it('archived since the ask: the same', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id, requestId } = await asked(w, tx)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update ledger_accounts set archived_at = now(),
        archived_by_user_id = ${w.org.owner.id}
        where organization_id = ${w.org.id} and id = (
          select l.account_id from posting_links p
          join journal_lines l on l.organization_id = p.organization_id and l.entry_id = p.entry_id
          where p.organization_id = ${w.org.id} and p.source_id = ${id}
            and p.event::text = 'recorded' limit 1)`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'approval_stale' },
      })
      expect(await endedNote(w, requestId)).toMatch(/is archived or switched off for/)
      expect(await entryLines(tx, w.org.id, id, 'voided')).toEqual([])
    }),
  )
})

describe('what the bill and Bills show', () => {
  it('the list marks an approved bill whose void waits, and only while it waits', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id, requestId } = await asked(w, tx)
      for (const chip of ['all', 'to_pay'] as const) {
        const list = await w.client(w.org.owner).finance.bills.list({ chip })
        expect(list.items.find((b) => b.id === id)?.voidWaiting, chip).toBe(true)
      }
      await w.client().approvals.cancel({ id: requestId })
      const list = await w.client(w.org.owner).finance.bills.list({ chip: 'all' })
      expect(list.items.find((b) => b.id === id)?.voidWaiting).toBe(false)
    }),
  )

  it('a rejected void shows who and why on the bill and in History', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id, requestId } = await asked(w, tx)
      await decide(
        await w.ctx(w.org.owner),
        { requestId, decision: 'reject', comment: 'Keep it: the PO is right.' },
        approvalPlugins(),
      )
      const bill = await w.client().finance.bills.get({ id })
      expect(bill.voidEnded).toEqual({
        kind: 'rejected',
        by: w.org.owner.name,
        note: 'Keep it: the PO is right.',
      })
      expect(bill.history.at(-1)).toMatchObject({
        kind: 'void_ended',
        by: w.org.owner.name,
        ended: 'rejected',
        note: 'Keep it: the PO is right.',
      })
    }),
  )

  it('a cancelled void says nothing on the bill; History says cancelled', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id, requestId } = await asked(w, tx)
      await w.client().approvals.cancel({ id: requestId })
      const bill = await w.client().finance.bills.get({ id })
      expect(bill.voidEnded).toBeNull()
      expect(bill.history.at(-1)).toMatchObject({ kind: 'void_ended', ended: 'cancelled' })
    }),
  )

  it('0109 guards approved → paid as well as approved → part_paid', T, () =>
    withRollback(async (tx) => {
      // 0108's flow refuses approved → paid today, and fires first, so a raw write can't reach
      // 0109's guard; slice 9 may allow paying in full in one go, and 0109 must hold then too.
      const r = await tx.execute<{ def: string }>(sql`
        select pg_get_triggerdef(t.oid) as def from pg_trigger t
        where t.tgname = 'vendor_bills_void_pending' and not t.tgisinternal`)
      expect(r.rows[0]?.def).toMatch(/ARRAY\['part_paid'::text, 'paid'::text\]/)
    }),
  )
})
