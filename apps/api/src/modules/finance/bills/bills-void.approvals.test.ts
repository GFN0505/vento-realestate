import { lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import type { DbOrTx } from '@/db/client'
import { isGuardViolation } from '@/lib/errors'
import { settle } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization } from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import {
  approveAs,
  entryLines,
  grniFor,
  noMail,
  rulesWorld,
  sentAndApproved,
} from './bills.approve.test-world'
import type { BillsWorld } from './bills.test-world'

// Voiding an approved bill is maker-checker (decision 0082, Finance slice 8 plan §5 addendum),
// through bills.void and the approvals engine: no rule refuses; a rule waits and changes nothing;
// the asker can't approve; the last approval voids it and posts the mirror on its own Lagos day,
// as the approver; cancel, reject, a second ask, a payment, a change or a locked month since; and
// nobody outside the organization or the company reaches it.

const T = { timeout: 120_000 }
const WHY = 'Recorded against the wrong PO.'

/** The last day of the current Lagos month, so that today is locked. */
function monthEnd() {
  const [y, m] = lagosTodayIso().split('-').map(Number)
  return new Date(Date.UTC(y ?? 0, m ?? 0, 0)).toISOString().slice(0, 10)
}

/** An approved bill (made by Tunde, approved by the owner) whose void Tunde asked for. */
async function asked(w: BillsWorld, tx: DbOrTx) {
  const { id } = await sentAndApproved(w, tx)
  const row = await w.billRow(id)
  const out = await w.client().finance.bills.void({ id, version: row.version, reason: WHY })
  const requestId = out.bill.voidWaiting?.requestId
  if (!requestId) throw new Error('the void is not waiting')
  return { id, version: row.version, requestId, out }
}

async function requestOf(tx: DbOrTx, requestId: string) {
  const r = await tx.execute<{ status: string; ended_reason: string | null; note: string | null }>(
    sql`select q.status::text, q.ended_reason::text,
      (select a.metadata->>'note' from audit_events a where a.organization_id = q.organization_id
        and a.action = 'approval.expired' and a.metadata->>'approvalRequestId' = q.id::text
        limit 1) as note
    from approval_requests q where q.id = ${requestId}`,
  )
  return r.rows[0]
}

async function billActions(tx: DbOrTx, orgId: string, id: string) {
  const r = await tx.execute<{ action: string; actor_name: string }>(sql`
    select action, actor_name from audit_events
    where organization_id = ${orgId} and target_id = ${id} and action like 'finance.bill.%'
    order by created_at, id`)
  return r.rows
}

describe('finance.bill.void: asking', () => {
  it('refuses with no rule: the bill stays approved and no request is saved', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id } = await sentAndApproved(w, tx)
      await tx.execute(sql`delete from approval_rules where organization_id = ${w.org.id}
        and action_key = 'finance.bill.void'`)
      const row = await w.billRow(id)
      await expect(
        w.client().finance.bills.void({ id, version: row.version, reason: WHY }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_rule' } })
      expect(await w.billRow(id)).toMatchObject({ status: 'approved', version: row.version })
    }),
  )

  it('waits for approval and changes nothing on the bill or in the books', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id, version, requestId, out } = await asked(w, tx)
      expect(out.notice).toMatch(/^Sent to .+ for approval$/)
      expect(out.bill).toMatchObject({
        status: 'approved',
        version,
        voided: null,
        voidEntry: null,
        voidWaiting: { requestId, by: 'Tunde Bakare', reason: WHY, waitingFor: 'Finance or Owner' },
        can: { void: false },
      })
      expect(out.bill.history.map((e) => e.kind)).toContain('void_asked')
      expect(await entryLines(tx, w.org.id, id, 'voided')).toEqual([])
      expect(await grniFor(tx, w)).toBe('0.00')
      const summary = await tx.execute<{ title: string; amount: string; reason: string }>(sql`
        select summary->>'title' as title, amount::text, reason from approval_requests
        where id = ${requestId}`)
      expect(summary.rows[0]).toEqual({
        title: 'Void bill BILL-0001 · BUA Distributors Ltd',
        amount: '21070000.00',
        reason: WHY,
      })
    }),
  )

  it('refuses a second void while one waits, whoever asks', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id, version, requestId } = await asked(w, tx)
      for (const who of [w.client(), w.client(w.org.owner)]) {
        await expect(
          who.finance.bills.void({ id, version, reason: 'Typed twice.' }),
        ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'void_pending', requestId } })
      }
      const n = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from approval_requests where subject_id = ${id} and action_key = 'finance.bill.void'`)
      expect(n.rows[0]?.n).toBe(1)
    }),
  )

  it('the database refuses paying a bill whose void waits (slice 9 guard)', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id } = await asked(w, tx)
      const e = await tx
        .transaction((sp) =>
          sp.execute(sql`update vendor_bills set status = 'part_paid', version = version + 1
            where id = ${id}`),
        )
        .then(
          () => null,
          (error: unknown) => error,
        )
      expect(isGuardViolation(e, 'vendor_bills_void_pending'), String(e)).toBe(true)
    }),
  )
})

describe('finance.bill.void: deciding', () => {
  it('keeps the asker from approving it', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id, requestId } = await asked(w, tx)
      await expect(approveAs(await w.ctx(w.tunde.user), requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'own_request' },
      })
      expect((await w.billRow(id)).status).toBe('approved')
    }),
  )

  it('the last approval voids it, posts the exact mirror today and audits the approver', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id, requestId } = await asked(w, tx)
      const out = await approveAs(await w.ctx(w.org.owner), requestId)
      await settle(tx)
      // The engine's "… approved" gives way to the void's own words after commit.
      expect(await out.afterCommit?.({ db: tx, mailer: noMail, organizationId: w.org.id })).toEqual(
        { notice: expect.stringMatching(/^BILL-0001 voided · JE-\d{4} reverses JE-\d{4}$/) },
      )
      const bill = await w.client().finance.bills.get({ id })
      expect(bill).toMatchObject({
        status: 'void',
        voidWaiting: null,
        voided: { by: w.org.owner.name, reason: WHY, askedBy: 'Tunde Bakare' },
      })
      const recorded = await entryLines(tx, w.org.id, id)
      const mirror = await entryLines(tx, w.org.id, id, 'voided')
      expect(mirror.map((l) => [l.code, l.debit, l.credit])).toEqual(
        recorded.map((l) => [l.code, l.credit, l.debit]),
      )
      expect(mirror[0]?.entry_date).toBe(lagosTodayIso())
      expect(await grniFor(tx, w)).toBe('19600000.00')
      const voided = (await billActions(tx, w.org.id, id)).filter(
        (a) => a.action === 'finance.bill.voided',
      )
      expect(voided).toEqual([{ action: 'finance.bill.voided', actor_name: w.org.owner.name }])
      expect((await requestOf(tx, requestId))?.status).toBe('approved')
    }),
  )

  it('the asker cancels it: the bill stays approved and can be voided again', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id, version, requestId } = await asked(w, tx)
      await expect(w.client(w.org.owner).approvals.cancel({ id: requestId })).rejects.toMatchObject(
        { code: 'NOT_FOUND' },
      )
      await w.client().approvals.cancel({ id: requestId })
      const bill = await w.client().finance.bills.get({ id })
      expect(bill).toMatchObject({ status: 'approved', version, voidWaiting: null })
      expect(bill.can.void).toBe(true)
      expect(bill.history.map((e) => e.kind)).toContain('void_ended')
      const again = await w.client().finance.bills.void({ id, version, reason: WHY })
      expect(again.bill.voidWaiting).not.toBeNull()
    }),
  )

  it('a rejection leaves the bill approved, with the comment in its history', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id, requestId } = await asked(w, tx)
      await decide(
        await w.ctx(w.org.owner),
        { requestId, decision: 'reject', comment: 'Keep it: the PO is right.' },
        approvalPlugins(),
      )
      expect((await w.billRow(id)).status).toBe('approved')
      const ended = await tx.execute<{ actor_name: string; comment: string }>(sql`
        select actor_name, metadata->>'comment' as comment from audit_events
        where target_id = ${id} and action = 'finance.bill.void_ended'`)
      expect(ended.rows).toEqual([
        { actor_name: w.org.owner.name, comment: 'Keep it: the PO is right.' },
      ])
    }),
  )

  it('refuses when the bill was paid since: the request expires saying so', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id, requestId } = await asked(w, tx)
      // Slice 9 pays bills; nothing does yet, so the status is forced past the guards.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update vendor_bills set status = 'part_paid', version = version + 1
        where id = ${id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'approval_stale' },
      })
      expect(await requestOf(tx, requestId)).toMatchObject({
        status: 'expired',
        ended_reason: 'stale',
        note: "BILL-0001 has payments recorded since this void was asked, so it can't be voided.",
      })
      expect((await w.billRow(id)).status).toBe('part_paid')
      expect(await entryLines(tx, w.org.id, id, 'voided')).toEqual([])
    }),
  )

  it('refuses when the bill changed since it was asked', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id, requestId } = await asked(w, tx)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update vendor_bills set version = version + 1 where id = ${id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'approval_stale' },
      })
      expect((await requestOf(tx, requestId))?.note).toBe(
        'BILL-0001 changed after this void was asked. Check the bill and ask again.',
      )
      expect((await w.billRow(id)).status).toBe('approved')
    }),
  )

  it('refuses when today is in a month locked since it was asked', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id, requestId } = await asked(w, tx)
      await lockBooksForTest(tx, w.org, w.victoria.id, monthEnd())
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'approval_stale' },
      })
      expect((await requestOf(tx, requestId))?.note).toMatch(/lock/i)
      expect((await w.billRow(id)).status).toBe('approved')
      expect(await entryLines(tx, w.org.id, id, 'voided')).toEqual([])
    }),
  )
})

describe('finance.bill.void: isolation', () => {
  it(
    'another organization and a member outside the company reach neither bill nor request',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await rulesWorld(tx)
        const { id, version, requestId } = await asked(w, tx)
        const other = await createOrganization(tx)
        const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
        for (const user of [other.owner, kemi.user]) {
          await expect(
            w.client(user).finance.bills.void({ id, version, reason: WHY }),
          ).rejects.toMatchObject({ code: 'NOT_FOUND' })
          await expect(w.client(user).approvals.get({ id: requestId })).rejects.toMatchObject({
            code: 'NOT_FOUND',
          })
          await expect(w.client(user).approvals.cancel({ id: requestId })).rejects.toMatchObject({
            code: 'NOT_FOUND',
          })
        }
        await expect(approveAs(await w.ctx(kemi.user), requestId)).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
        await expect(
          approveAs(await contextFor(tx, other.owner, other), requestId),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
        expect((await w.billRow(id)).status).toBe('approved')
      }),
  )
})
