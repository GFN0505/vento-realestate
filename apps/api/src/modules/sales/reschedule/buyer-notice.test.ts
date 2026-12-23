import { addDays, RESCHEDULE_WORDS } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { scheduleReschedules } from '@/db/schema'
import { scheduleOf } from '@/modules/payments/money-read'
import { INSTALMENT } from '@/modules/payments/reschedule/reschedule.test-world'
import { loadStatement } from '@/modules/payments/statement/statement-snapshot'
import { withRollback } from '@/test/db'
import { pdfBytesText } from '@/test/pdf-bytes'
import { tippingOffIn } from '@/test/tipping-off'
import { TODAY } from '../sales.test-world'
import { salesRescheduleWorld } from './reschedule.test-world'

// The buyer's notice after a reschedule (Sales slice 8 plan §8, PR 4): the cases through the real
// `approvals.decide` route that the plug-in tests don't reach.

const T = { timeout: 30_000 }
const NEXT = addDays(TODAY, 30)

async function setup(tx: DbOrTx, o: { fx?: string } = {}) {
  const w = await salesRescheduleWorld(tx)
  await w.rule()
  const { sub } = await w.partPaid('A-02', o.fx ? [] : [INSTALMENT, INSTALMENT, '1000000.00'], o)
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

describe('the buyer’s notice through approvals.decide', T, () => {
  it('emails a pound plan in pounds with the foreign-transfer line and no naira equivalent', () =>
    withRollback(async (tx) => {
      const { decide, tagged } = await setup(tx, { fx: '1960.000000' })
      const out = await decide()
      expect(out.notice).toBe(RESCHEDULE_WORDS.toasts.emailed('Adaeze'))
      const [m, ...more] = tagged('reschedule')
      expect(more).toEqual([])
      expect(m?.text).toContain('£')
      expect(m?.text).toMatch(/foreign transfer/i)
      // Pounds only: the naira equivalent is for the approver, never the buyer.
      expect(`${m?.text}\n${m?.html}`).not.toMatch(/₦|≈|NGN|1960/)
      const pdf = pdfBytesText(m?.attachments?.[0]?.content ?? new Uint8Array())
      expect(pdf.text).toContain('£')
      expect(tippingOffIn(`${m?.subject}\n${m?.text}\n${m?.html}\n${pdf.text}`)).toEqual([])
    }))

  it('answers not emailed when the send is skipped, and emails the maker', () =>
    withRollback(async (tx) => {
      const { w, sub, aisha, decide, tagged } = await setup(tx)
      const send = aisha.mailer.send
      aisha.mailer.send = async (message) =>
        message.tag === 'reschedule' ? { status: 'skipped' } : send(message)
      const out = await decide()
      expect(out.notice).toBe(RESCHEDULE_WORDS.toasts.notEmailed('Adaeze'))
      expect(tagged('sales_alert')).toHaveLength(1)
      expect((await w.records(sub)).length).toBe(1)
    }))

  it('answers the engine’s own notice when the request is rejected: no buyer is emailed', () =>
    withRollback(async (tx) => {
      const { request, aisha, tagged } = await setup(tx)
      const out = await aisha.client.approvals.decide({
        requestId: request.requestId,
        decision: 'reject',
        comment: 'Talk to the buyer first',
      })
      expect(out).toMatchObject({ ran: false })
      expect(out.notice).toMatch(/rejected/)
      expect(tagged('reschedule')).toEqual([])
    }))
})

describe('the statement after a reschedule: revisions and endings', T, () => {
  const statementOf = async (w: Awaited<ReturnType<typeof setup>>['w'], sub: string) =>
    (await loadStatement(await w.ctxOf(w.grace.user), sub, TODAY)).snapshot

  it('shows the date of the latest reschedule once there are two', () =>
    withRollback(async (tx) => {
      const { w, sub, decide } = await setup(tx)
      await decide()
      // The first was ten days ago.
      // A reschedule is never edited in production; the test steps round that guard to age it.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(scheduleReschedules)
        .set({ createdAt: sql`now() - interval '10 days'` })
        .where(eq(scheduleReschedules.subscriptionId, sub))
      await tx.execute(sql`set local session_replication_role = origin`)
      expect((await statementOf(w, sub)).revisedOn).toBe(addDays(TODAY, -10))
      const second = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      await w.approved(second.requestId)
      expect((await statementOf(w, sub)).revisedOn).toBe(TODAY)
    }))

  it('lists rows voided by the ending but never rows voided by the reschedule', () =>
    withRollback(async (tx) => {
      const { w, sub, decide } = await setup(tx)
      await decide()
      const requestId = await w.askEnd(sub, 'cancelled')
      await w.approve(w.aisha.user, requestId)
      await w.approve(w.org.owner, requestId)
      await w.checkNow()
      const all = await scheduleOf(tx, w.org.id, sub, TODAY)
      const byReschedule = all.filter((l) => l.voidReason === 'rescheduled')
      const byEnding = all.filter((l) => l.status === 'void' && l.voidReason !== 'rescheduled')
      expect(byReschedule.length).toBeGreaterThan(0)
      expect(byEnding.length).toBeGreaterThan(0)
      const snap = await statementOf(w, sub)
      expect(snap.schedule.filter((r) => r.status === 'void')).toHaveLength(byEnding.length)
      expect(snap.schedule).toHaveLength(all.length - byReschedule.length)
      expect(snap.revisedOn).toBe(TODAY)
    }))

  it('carries no AML word when the sale once held cash that was reversed', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT, INSTALMENT, '1000000.00'])
      const held = await w.record(w.tunde.user, sub, '6000000.00', { method: 'cash' })
      expect(held.held).toBe(true)
      const asked = await w.client(w.tunde.user).client.finance.receipts.reverse({
        id: held.receipt.id,
        reason: 'aml_review',
        note: 'Returned to the payer',
      })
      if (asked.status !== 'pending') throw new Error('expected pending')
      await w.approved(asked.requestId)
      const request = await w.ask(sub, { months: 30, nextDueOn: NEXT })
      const aisha = w.client(w.aisha.user)
      await aisha.client.approvals.decide({ requestId: request.requestId, decision: 'approve' })
      await w.checkNow()
      const [m] = aisha.mailer.messages.filter((x) => x.tag === 'reschedule')
      const pdf = pdfBytesText(m?.attachments?.[0]?.content ?? new Uint8Array())
      const seen = `${m?.subject}\n${m?.text}\n${m?.html}\n${pdf.text}\n${pdf.metadata}`
      expect(seen).not.toMatch(/held|hold|aml|suspicious|review/i)
      expect(tippingOffIn(seen)).toEqual([])
    }))
})
