import {
  type ApprovalChange,
  addDays,
  Decimal,
  dueDateText,
  findBareVento,
  RESCHEDULE_WORDS,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, contacts } from '@/db/schema'
import { INSTALMENT } from '@/modules/payments/reschedule/reschedule.test-world'
import { withRollback } from '@/test/db'
import { createApprovalRule } from '@/test/factories'
import { pdfBytesText } from '@/test/pdf-bytes'
import { tippingOffIn } from '@/test/tipping-off'
import { TODAY } from '../sales.test-world'
import { onMoneyChanged } from '../seam'
import { salesRescheduleWorld } from './reschedule.test-world'

// The seam rule (0042): the approval tells Sales the sale's money changed, once, in its
// transaction. The real function still runs; the mock only counts the calls.
vi.mock('../seam', async (original) => {
  const real = await original<typeof import('../seam')>()
  return { ...real, onMoneyChanged: vi.fn(real.onMoneyChanged) }
})
const seamCalls = vi.mocked(onMoneyChanged)
const calledFor = (sub: string) =>
  seamCalls.mock.calls
    .filter(([, , ids]) => ids.includes(sub))
    .map(([, , ids, today]) => [ids, today])

beforeEach(() => {
  seamCalls.mockClear()
})

// sales.schedule.reschedule through the real service (decision 0024's plug-in test, plan §8
// *Approval*): never without a rule or an approver, nothing changes while it waits, the maker
// can't approve, the summary shows the frozen facts, and the last approval writes the record,
// voids and inserts the rows, moves part payments and audits it all in one transaction.

const T = { timeout: 30_000 }
const NEXT = addDays(TODAY, 30)

const field = (changes: ApprovalChange[], f: string) => changes.find((c) => c.field === f)

describe('sales.schedule.reschedule', T, () => {
  it('refuses with no rule, and with nobody else able to approve, saving nothing', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      await expect(w.ask(sub, { months: 12, nextDueOn: NEXT })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'no_rule' },
        message:
          'Rescheduling a payment plan needs an approval rule for Victoria Gardens Dev. Ltd. Ask an owner to add one in Approval rules.',
      })
      // Admin is limited to Parkview's company: nobody covers Victoria Gardens.
      await createApprovalRule(tx, w.org, {
        actionKey: 'sales.schedule.reschedule',
        steps: [['admin']],
      })
      await expect(w.ask(sub, { months: 12, nextDueOn: NEXT })).rejects.toMatchObject({
        data: { reason: 'no_approver' },
      })
      expect(await w.audits('sales.schedule.reschedule_requested', sub)).toEqual([])
      expect(await w.records(sub)).toEqual([])
    }))

  it('describes the reschedule, changes nothing while it waits, and keeps the maker out', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT, INSTALMENT, '1000000.00'])
      const before = await w.moneyOf(sub)
      const rowsBefore = await w.rows(sub)
      const asked = await w.ask(sub, { months: 30, nextDueOn: NEXT })
      expect(asked.notice).toBe('Sent to Finance for approval')
      expect(asked.subscription.pendingReschedule).toMatchObject({
        requestId: asked.requestId,
        waitingFor: 'Finance',
        askedBy: 'Grace Umeh',
      })
      expect(asked.subscription.can.reschedule).toBe(false)
      const req = await w.request(asked.requestId)
      expect(req).toMatchObject({
        actionKey: 'sales.schedule.reschedule',
        module: 'sales',
        status: 'pending',
        amount: '53541666.00',
        currency: 'NGN',
        ngnAmount: '53541666.00',
        stepCount: 1,
        reason: 'Buyer asked for more time after a bad quarter',
      })
      const summary = req?.summary as { title: string; changes: ApprovalChange[] }
      expect(summary.title).toMatch(/^Reschedule SUB-\d{4}$/)
      expect(summary).toMatchObject({
        actionLabel: 'Approve new schedule',
        subjectRef: { kind: 'reschedule', subscriptionId: sub },
      })
      expect(field(summary.changes, 'Balance')?.after).toBe('₦53,541,666.00 · stays the same')
      expect(field(summary.changes, 'Monthly')).toMatchObject({
        before: '₦2,479,167.00',
        after: '₦1,784,723.00',
      })
      expect(field(summary.changes, 'Part rows')?.after).toBe(
        'Instalment 3: ₦1,000,000.00 paid stays',
      )
      expect(field(summary.changes, 'Rescheduled before')?.after).toBe('never')
      expect(field(summary.changes, 'Overdue now')?.after).toBe('None')
      expect(field(summary.changes, 'Interest and charges')?.after).toBe('None added')
      await expect(w.approve(w.grace.user, asked.requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'own_request' },
      })
      expect(await w.rows(sub)).toEqual(rowsBefore)
      expect(await w.moneyOf(sub)).toEqual(before)
      const [requested] = await w.audits('sales.schedule.reschedule_requested', sub)
      expect(requested?.metadata).toMatchObject({
        requestId: asked.requestId,
        fromVersion: 1,
        balance: '53541666.00',
        amountNgn: '53541666.00',
        months: 30,
        nextDueOn: NEXT,
        reason: 'more_time',
      })
    }))

  it('runs on the last approval: the record, the rows, the moved allocation and the audit', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT, INSTALMENT, '1000000.00'])
      // The setup receipts tell Sales too; only the reschedule's own calls count here.
      seamCalls.mockClear()
      const before = await w.moneyOf(sub)
      const version = await w.versionOf(sub)
      const asked = await w.ask(sub, { months: 30, nextDueOn: NEXT })
      // Asking changes nothing, so Sales hears nothing.
      expect(calledFor(sub)).toEqual([])
      const out = await w.approved(asked.requestId)
      expect(calledFor(sub)).toEqual([[[sub], TODAY]])
      expect(out).toMatchObject({ ran: true, notice: 'New schedule approved · emailed to Adaeze' })
      expect((await w.request(asked.requestId))?.status).toBe('approved')
      const [record] = await w.records(sub)
      expect(record).toMatchObject({
        fromVersion: 1,
        toVersion: 2,
        months: 30,
        nextDueOn: NEXT,
        balance: '53541666.00',
        amountNgn: '53541666.00',
        received: before.received,
        approvalRequestId: asked.requestId,
        requestedByUserId: w.grace.user.id,
        approvedBy: [{ name: 'Aisha Bello', position: 1 }],
        replacedMonths: 24,
      })
      const rows = await w.rows(sub)
      const added = rows.filter((r) => r.rescheduleId === record?.id)
      expect(added).toHaveLength(31)
      expect(added[0]).toMatchObject({ label: 'Instalment 3', amount: '1000000.00' })
      expect(added[0]?.splitFromRowId).not.toBeNull()
      expect(added.slice(1, 30).every((r) => r.amount === '1784723.00')).toBe(true)
      expect(added[30]).toMatchObject({ label: 'Instalment 33', amount: '1784699.00' })
      expect(await w.moneyOf(sub)).toMatchObject({
        contractTotal: before.contractTotal,
        received: before.received,
        balance: before.balance,
        credit: '0.00',
      })
      expect(await w.versionOf(sub)).toBe((version ?? 0) + 1)
      const [done] = await w.audits('sales.schedule.rescheduled', sub)
      expect(done?.metadata).toMatchObject({
        rescheduleId: record?.id,
        rowsVoided: 22,
        rowsAdded: 31,
        allocationsMoved: 1,
        partRows: 1,
        balanceBefore: '53541666.00',
        balanceAfter: '53541666.00',
        approvalRequestId: asked.requestId,
        approvedBy: [{ name: 'Aisha Bello', position: 1 }],
      })
      const [voided] = await w.audits('sales.schedule.voided', sub)
      expect(voided?.metadata).toMatchObject({ reason: 'rescheduled', rescheduleId: record?.id })
      const detail = await w.client(w.grace.user).client.sales.subscriptions.get({ id: sub })
      expect(detail.rescheduled).toEqual({ count: 1, lastOn: TODAY })
      expect(detail.pendingReschedule).toBeNull()
      expect(detail.schedule.some((l) => l.voidReason === 'rescheduled')).toBe(false)
      expect(detail.schedule.filter((l) => l.part)).toHaveLength(1)
    }))

  it('leaves the sale unchanged when rejected or cancelled', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      seamCalls.mockClear()
      const rows = await w.rows(sub)
      const first = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      await w.client(w.aisha.user).client.approvals.decide({
        requestId: first.requestId,
        decision: 'reject',
        comment: 'Talk to the buyer first',
      })
      expect((await w.request(first.requestId))?.status).toBe('rejected')
      const second = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      await w.client(w.grace.user).client.approvals.cancel({ id: second.requestId })
      expect((await w.request(second.requestId))?.status).toBe('cancelled')
      expect(await w.rows(sub)).toEqual(rows)
      expect(await w.records(sub)).toEqual([])
      expect(calledFor(sub)).toEqual([])
    }))

  it('asks for a pound plan in naira at the sale’s own rate', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [], { fx: '1960.000000' })
      const money = await w.moneyOf(sub)
      const asked = await w.ask(sub, { months: 9, nextDueOn: NEXT })
      const req = await w.request(asked.requestId)
      const ngn = new Decimal(money.balance).times('1960').toFixed(2)
      expect(req).toMatchObject({ amount: money.balance, currency: 'GBP', ngnAmount: ngn })
      await w.approved(asked.requestId)
      const [record] = await w.records(sub)
      expect(record).toMatchObject({ currency: 'GBP', fxRate: '1960.000000', amountNgn: ngn })
    }))
})

// Sales slice 8 plan §8 *Statement*, PR 4: after the approval commits, the buyer is emailed the new
// schedule with the statement attached (a system send), and the approver's toast follows what
// actually happened; whoever asked hears when it didn't go.
describe('sales.schedule.reschedule: the buyer’s notice', T, () => {
  const issued = (
    tx: DbOrTx,
    organizationId: string,
    action:
      | 'finance.statement.issued'
      | 'finance.statement.not_issued' = 'finance.statement.issued',
  ) =>
    tx
      .select({ actor: auditEvents.actorName, meta: auditEvents.metadata })
      .from(auditEvents)
      .where(and(eq(auditEvents.organizationId, organizationId), eq(auditEvents.action, action)))

  /** Adaeze's A-02 part paid, a 30-month reschedule asked by Grace; Aisha's client decides. */
  async function asked(tx: DbOrTx) {
    const w = await salesRescheduleWorld(tx)
    await w.rule()
    const { sub } = await w.partPaid('A-02', [INSTALMENT, INSTALMENT, '1000000.00'])
    const request = await w.ask(sub, { months: 30, nextDueOn: NEXT })
    const aisha = w.client(w.aisha.user)
    const decide = async () => {
      const out = await aisha.client.approvals.decide({
        requestId: request.requestId,
        decision: 'approve',
      })
      await w.checkNow()
      return out
    }
    const tagged = (tag: string) => aisha.mailer.messages.filter((m) => m.tag === tag)
    return { w, sub, request, aisha, decide, tagged }
  }

  it('emails the buyer the new schedule and statement, audited as System, and says so', () =>
    withRollback(async (tx) => {
      const { w, sub, request, decide, tagged } = await asked(tx)
      const out = await decide()
      expect(out.notice).toBe('New schedule approved · emailed to Adaeze')
      const [m, ...more] = tagged('reschedule')
      expect(more).toEqual([])
      expect(m).toMatchObject({
        to: 'adaeze.okonkwo@example.com',
        fromName: 'Victoria Gardens Dev. Ltd',
      })
      expect(m?.subject).toMatch(/: your new payment schedule for Unit A-02$/)
      expect(m?.text).toContain(
        `your balance of ₦53,541,666.00 for Unit A-02, ${w.vg.name} is now 30 monthly payments of ₦1,784,723.00 from ${dueDateText(NEXT)}.`,
      )
      expect(m?.text).toContain('₦1,784,699.00 on')
      expect(m?.text).toContain("Payments you've already made are unchanged.")
      const pdf = pdfBytesText(m?.attachments?.[0]?.content ?? new Uint8Array())
      expect(pdf.text).toContain(RESCHEDULE_WORDS.statementLine(TODAY))
      expect(pdf.text).toContain('Instalment 3 (part)')
      expect(tippingOffIn(`${m?.subject}\n${m?.text}\n${m?.html}\n${pdf.text}`)).toEqual([])
      // Decision 0045: the developer's brand only ("Vento Homes" is the test customer's name).
      const seen = `${m?.subject}\n${m?.text}\n${m?.html}\n${pdf.text}\n${pdf.metadata}`
      expect(seen).not.toMatch(/Vento Real Estate|REAL ESTATE/i)
      expect(findBareVento(seen)).toEqual([])
      // Only the buyer: the maker hears of a send only when it didn't go.
      expect(tagged('sales_alert')).toEqual([])
      expect(await issued(tx, w.org.id)).toEqual([
        {
          actor: 'System',
          meta: {
            asAt: TODAY,
            delivery: 'email',
            reason: 'rescheduled',
            approvalRequestId: request.requestId,
            entityId: w.victoria.id,
            projectId: w.vg.id,
          },
        },
      ])
      expect((await w.records(sub)).length).toBe(1)
    }))

  it('tells the approver and the maker when the send fails, and audits no send', () =>
    withRollback(async (tx) => {
      const { w, sub, aisha, decide, tagged } = await asked(tx)
      const send = aisha.mailer.send
      // A provider that throws on the buyer's email only; the maker's email still goes.
      aisha.mailer.send = async (message) => {
        if (message.tag === 'reschedule') throw new Error('provider down')
        return send(message)
      }
      const out = await decide()
      expect(out.notice).toBe(
        'New schedule approved · not emailed to Adaeze. Email the statement from the sale.',
      )
      expect(tagged('reschedule')).toEqual([])
      const [maker, ...more] = tagged('sales_alert')
      expect(more).toEqual([])
      expect(maker?.to).toBe(w.grace.user.email.toLowerCase())
      expect(maker?.text).toContain(
        "The new schedule wasn't emailed to Adaeze. Email the statement from the sale.",
      )
      expect(await issued(tx, w.org.id)).toEqual([])
      expect(await issued(tx, w.org.id, 'finance.statement.not_issued')).toMatchObject([
        { actor: 'System', meta: { outcome: 'failed', reason: 'rescheduled' } },
      ])
      // The schedule stands.
      expect((await w.records(sub)).length).toBe(1)
    }))

  it('reports a send the provider refused as not emailed', () =>
    withRollback(async (tx) => {
      const { aisha, decide, tagged } = await asked(tx)
      const send = aisha.mailer.send
      // The engine's own "Approved" email to the maker goes first; only the buyer's is refused.
      aisha.mailer.send = async (message) =>
        message.tag === 'reschedule' ? { status: 'failed', kind: 'rejected' } : send(message)
      const out = await decide()
      expect(out.notice).toBe(RESCHEDULE_WORDS.toasts.notEmailed('Adaeze'))
      expect(tagged('sales_alert')).toHaveLength(1)
    }))

  it('applies with no email on file, telling the approver and the maker to share it', () =>
    withRollback(async (tx) => {
      const { w, sub, decide, tagged } = await asked(tx)
      await tx.update(contacts).set({ email: null }).where(eq(contacts.id, w.adaeze.id))
      const out = await decide()
      expect(out.notice).toBe(
        'New schedule approved · Adaeze has no email. Share the statement from the sale.',
      )
      expect(tagged('reschedule')).toEqual([])
      const [maker] = tagged('sales_alert')
      expect(maker?.text).toContain('Adaeze has no email. Share the statement from the sale.')
      expect(await issued(tx, w.org.id)).toEqual([])
      expect(await issued(tx, w.org.id, 'finance.statement.not_issued')).toMatchObject([
        { actor: 'System', meta: { outcome: 'no_email', reason: 'rescheduled' } },
      ])
      expect((await w.records(sub)).length).toBe(1)
    }))
})
