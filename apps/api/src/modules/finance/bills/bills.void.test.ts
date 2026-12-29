import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import { settle } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { createMember, createOrganization } from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import {
  approveAs,
  entryLines,
  grniFor,
  REASON,
  rulesWorld,
  sentAndApproved,
} from './bills.approve.test-world'

// The approval's other endings and void (Finance slice 8 plan §5, §11 "approval", "void"): with
// no rule a bill stays a draft; its maker and changers can't approve it; a rejection or a month
// locked since hands it back as a draft saying why; a void before payment frees what it took and,
// once approved, posts the exact mirror of its entry.

const T = { timeout: 120_000 }
const WHY = 'Duplicate of BUA-INV-55820, typed twice.'

async function waitingBill(w: Awaited<ReturnType<typeof rulesWorld>>) {
  const file = await w.invoiceFile()
  const made = await w.client().finance.bills.create({ ...w.poBill(), invoiceFileId: file.id })
  const sent = await w.client().finance.bills.send({
    id: made.id,
    version: made.version,
    reason: REASON,
  })
  return { id: made.id, version: sent.bill.version, requestId: sent.bill.waiting?.requestId ?? '' }
}

async function actions(tx: Parameters<typeof settle>[0], orgId: string, id: string) {
  const r = await tx.execute<{ action: string }>(sql`
    select action from audit_events where organization_id = ${orgId} and target_id = ${id}
    order by created_at, id`)
  return r.rows.map((x) => x.action)
}

describe('bills: sending, approving and the endings', () => {
  it('refuses to send without a rule, without an invoice, or at an old version', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const bare = await w.client().finance.bills.create(w.poBill())
      await expect(
        w.client().finance.bills.send({ id: bare.id, version: bare.version, reason: REASON }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'invoice_missing' } })
      const file = await w.invoiceFile()
      const { entityId: _e, ...fields } = w.poBill({ invoiceFileId: file.id })
      const ok = await w
        .client()
        .finance.bills.update({ ...fields, id: bare.id, version: bare.version })
      await expect(
        w.client().finance.bills.send({ id: ok.id, version: bare.version, reason: REASON }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'stale' } })
      await tx.execute(sql`delete from approval_rule_steps where organization_id = ${w.org.id}`)
      await tx.execute(sql`delete from approval_rules where organization_id = ${w.org.id}
        and action_key = 'finance.bill.approve'`)
      await expect(
        w.client().finance.bills.send({ id: ok.id, version: ok.version, reason: REASON }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_rule' } })
      expect((await w.billRow(ok.id)).status).toBe('draft')
    }),
  )

  it(
    'refuses to send when the maker is the only Finance or Owner member; saves no request',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await rulesWorld(tx)
        // Tunde becomes a viewer: the owner is the only one who could approve, and made the bill.
        await tx.execute(sql`update members set role_id = ${w.org.roleIds.get('viewer')}
        where organization_id = ${w.org.id} and user_id = ${w.tunde.user.id}`)
        const file = await w.invoiceFile(w.org.owner)
        const owner = w.client(w.org.owner)
        const made = await owner.finance.bills.create({ ...w.poBill(), invoiceFileId: file.id })
        await expect(
          owner.finance.bills.send({ id: made.id, version: made.version, reason: REASON }),
        ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_approver' } })
        expect(await w.billRow(made.id)).toMatchObject({
          status: 'draft',
          version: made.version,
          approvalRequestId: null,
        })
        const saved = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from approval_requests
        where organization_id = ${w.org.id} and subject_id = ${made.id}`)
        expect(saved.rows[0]?.n).toBe(0)
      }),
  )

  it('keeps the maker and anyone who changed the draft from approving it', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waitingBill(w)
      await expect(approveAs(await w.ctx(w.tunde.user), b.requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      expect((await w.billRow(b.id)).status).toBe('waiting')
    }),
  )

  it('a rejection hands it back as a draft with the comment; it can be sent again', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waitingBill(w)
      await decide(
        await w.ctx(w.org.owner),
        { requestId: b.requestId, decision: 'reject', comment: 'Wrong invoice date.' },
        approvalPlugins(),
      )
      await settle(tx)
      const back = await w.client().finance.bills.get({ id: b.id })
      expect(back).toMatchObject({
        status: 'draft',
        version: b.version + 1,
        waiting: null,
        cameBack: { kind: 'rejected', note: 'Wrong invoice date.' },
      })
      expect(await actions(tx, w.org.id, b.id)).toContain('finance.bill.sent_back')
      const again = await w
        .client()
        .finance.bills.send({ id: b.id, version: back.version, reason: REASON })
      expect(again.bill.status).toBe('waiting')
      expect(again.bill.cameBack).toBeNull()
    }),
  )

  it('a month locked after sending expires the request with the lock words', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waitingBill(w)
      await lockBooksForTest(tx, w.org, w.victoria.id, '2026-12-31')
      await expect(approveAs(await w.ctx(w.org.owner), b.requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
      })
      const back = await w.client().finance.bills.get({ id: b.id })
      expect(back.status).toBe('draft')
      expect(back.cameBack).toMatchObject({ kind: 'stale', note: expect.stringContaining('lock') })
      expect(await entryLines(tx, w.org.id, b.id)).toEqual([])
    }),
  )

  it('a vendor archived after sending expires the request; nothing posts', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waitingBill(w)
      await tx.execute(sql`update contacts set archived_at = now()
        where organization_id = ${w.org.id} and id = ${w.bua.id}`)
      await expect(approveAs(await w.ctx(w.org.owner), b.requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
      })
      expect((await w.billRow(b.id)).status).toBe('draft')
      expect(await entryLines(tx, w.org.id, b.id)).toEqual([])
    }),
  )
})

describe('bills.void', () => {
  it('a draft: nothing posts and what it took is free again', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const made = await w.client().finance.bills.create(w.poBill())
      const voided = await w
        .client()
        .finance.bills.void({ id: made.id, version: made.version, reason: WHY })
      await settle(tx)
      expect(voided).toMatchObject({
        status: 'void',
        voided: { reason: WHY },
        voidEntry: null,
        match: null,
        whtPreview: null,
        can: { edit: false, send: false, void: false },
      })
      const free = await w.client().finance.bills.unbilled({ purchaseOrderId: w.po.id })
      expect(free.lines[0]?.available).toBe('2000.000')
      expect(await actions(tx, w.org.id, made.id)).toContain('finance.bill.voided')
    }),
  )

  it('a waiting bill: its request is cancelled first and nothing posts', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waitingBill(w)
      const voided = await w
        .client(w.org.owner)
        .finance.bills.void({ id: b.id, version: b.version, reason: WHY })
      await settle(tx)
      expect(voided.status).toBe('void')
      const req = await tx.execute<{ status: string }>(sql`
        select status::text from approval_requests where id = ${b.requestId}`)
      expect(req.rows[0]?.status).toBe('cancelled')
      const done = await actions(tx, w.org.id, b.id)
      expect(done).toContain('finance.bill.voided')
      // The void is the event: the cancel's hand-back isn't audited as sent back.
      expect(done).not.toContain('finance.bill.sent_back')
    }),
  )

  it('an approved bill posts the exact mirror and puts the goods back on 2120', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id } = await sentAndApproved(w, tx)
      const row = await w.billRow(id)
      const voided = await w
        .client(w.org.owner)
        .finance.bills.void({ id, version: row.version, reason: WHY })
      await settle(tx)
      expect(voided.voidEntry).not.toBeNull()
      const recorded = await entryLines(tx, w.org.id, id)
      const mirror = await entryLines(tx, w.org.id, id, 'voided')
      expect(mirror.map((l) => [l.code, l.debit, l.credit])).toEqual(
        recorded.map((l) => [l.code, l.credit, l.debit]),
      )
      expect(mirror[0]?.description).toMatch(/^Void of bill BILL-0001/)
      expect(await grniFor(tx, w)).toBe('19600000.00')
      // Freed: a new bill takes the same goods and clears them again.
      await sentAndApproved(w, tx, w.poBill({ invoiceNumber: 'BUA-INV-55821-R' }))
      expect(await grniFor(tx, w)).toBe('0.00')
    }),
  )

  it('refuses a second void, an old version, and anyone without Finance edit', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const made = await w.client().finance.bills.create(w.poBill())
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      await expect(
        w.client(viewer.user).finance.bills.void({ id: made.id, version: 1, reason: WHY }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(
        w.client().finance.bills.void({ id: made.id, version: made.version + 3, reason: WHY }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'stale' } })
      const v = await w
        .client()
        .finance.bills.void({ id: made.id, version: made.version, reason: WHY })
      await expect(
        w.client().finance.bills.void({ id: made.id, version: v.version, reason: WHY }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'bill_void' } })
    }),
  )

  it('finds no bill outside the organization or the member’s companies', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const made = await w.client().finance.bills.create(w.poBill())
      const other = await createOrganization(tx)
      const theirs = w.client(other.owner)
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      for (const who of [theirs, w.client(kemi.user)]) {
        await expect(
          who.finance.bills.void({ id: made.id, version: made.version, reason: WHY }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
        await expect(
          who.finance.bills.send({ id: made.id, version: made.version, reason: REASON }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
        await expect(who.finance.bills.invoiceLink({ id: made.id })).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
      }
      expect((await w.billRow(made.id)).status).toBe('draft')
    }),
  )
})

describe('bills.invoiceLink', () => {
  it('a 5-minute attachment link named by the bill, audited; none without a file', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const ten = { invoiceTotal: '105350.00' }
      const bare = await w.client().finance.bills.create(w.poBill(ten, { quantity: '10' }))
      await expect(w.client().finance.bills.invoiceLink({ id: bare.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      const file = await w.invoiceFile()
      const made = await w
        .client()
        .finance.bills.create(
          w.poBill(
            { ...ten, invoiceFileId: file.id, invoiceNumber: 'BUA-INV-9' },
            { quantity: '10' },
          ),
        )
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      const link = await w.client(viewer.user).finance.bills.invoiceLink({ id: made.id })
      expect(link.fileName).toBe(`${made.number} · BUA-INV-9`)
      expect(link.url).toContain('attachment')
      expect(await actions(tx, w.org.id, made.id)).toContain('finance.bill.invoice_link_issued')
    }),
  )
})
