import { dueDateText as dueText } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { paymentSettings, receipts, salesCalls, subscriptions } from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { TODAY } from '@/modules/sales/sales.test-world'
import { availabilityForOrganization } from '@/platform/snapshot'
import { withRollback } from '@/test/db'
import { createBuyer, createKyc, setOverride } from '@/test/factories'
import { tippingOffIn } from '@/test/tipping-off'
import {
  at,
  onDay,
  type RemindersWorld,
  remindersWorld,
  reverseForAml,
  reverseSmallReceipt,
} from './reminders.test-world'
import { runReminders } from './run'

// The automatic reminders job (Sales slice 7 plan §8, decision 0052): off until Finance turns it
// on; each due stage once, a 2-day catch-up, quiet hours, one message per sale covering every row
// due or overdue, in the plan's currency with that currency's account; skips paid rows, sales
// that aren't active, promises (capped at 30 days from a run's first), buyers without an email,
// and organizations without `finance`.

const ADAEZE = 'adaeze.okonkwo@example.com'
const CHIDI = 'chidi.eze@example.com'

describe('reminders job: the switch and the stages', { timeout: 30_000 }, () => {
  it('sends nothing while automatic reminders are off (the default)', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      await w.activeSale('A-02', { dueOn: TODAY })
      expect(await w.run()).toBeNull()
      expect(await w.reminders()).toEqual([])
      expect(w.mailer.messages).toEqual([])
    }))

  it('emails the buyer on the due day once, from the company, recording the row and stage', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: TODAY })
      await w.turnOn()
      expect(await w.run()).toMatchObject({ sent: 1, failed: 0 })
      const [mail] = w.inbox(ADAEZE)
      expect(mail?.subject).toBe(`${w.org.name}: payment due for Unit A-02`)
      expect(mail?.fromName).toBe('Victoria Gardens Dev. Ltd')
      expect(mail?.tag).toBe('reminder')
      expect(mail?.text.split('\n')[0]).toBe(
        `Hello Adaeze, instalment 1 of ₦2,479,167.00 for Unit A-02, Victoria Gardens Phase 2 is due today, ${dueText(TODAY)}.`,
      )
      // B1: the exact amount to send, the bank account and the payment reference (SUB0001R…).
      expect(mail?.text).toMatch(
        /Pay ₦2,479,167\.00 to Wema Bank 0123456789 \(Collections\)\. Payment reference: SUB\d{4,}[A-Z]\./,
      )
      expect(mail?.text).not.toMatch(/reply/i)
      expect(w.mailer.messages).toHaveLength(1)
      const [r] = await w.reminders(sale.id)
      expect(r).toMatchObject({ kind: 'automatic', status: 'sent', sentOn: TODAY, attempts: 1 })
      expect(JSON.stringify(r?.facts)).not.toContain('example.com')
      expect(await w.stages(sale.id)).toEqual([{ rowId: sale.rows[0]?.id, stage: 'due_day' }])
      const [event] = await w.audits('finance.reminder.sent')
      expect(event).toMatchObject({ actorName: 'System', actorUserId: null, targetId: sale.id })
      expect(event?.metadata).toMatchObject({ kind: 'automatic', stages: ['due_day'], rows: 1 })
      expect(JSON.stringify(event)).not.toContain('example.com')
      // A second run the same day sends nothing.
      expect(await w.run()).toMatchObject({ sent: 0 })
      expect(w.mailer.messages).toHaveLength(1)
    }))

  it('never repeats a stage the next days, then sends the next stage on its day', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: TODAY })
      await w.turnOn()
      await w.run()
      for (const n of [1, 2, 3]) expect(await w.run(w.day(n))).toMatchObject({ sent: 0 })
      expect(await w.run(w.day(7))).toMatchObject({ sent: 1 })
      const overdue = w.inbox(ADAEZE)[1]
      expect(overdue?.subject).toBe(`${w.org.name}: payment reminder for Unit A-02`)
      expect(overdue?.text.split('\n')[0]).toBe(
        `Hello Adaeze, ₦2,479,167.00 for Unit A-02, Victoria Gardens Phase 2 is overdue since ${dueText(TODAY)}.`,
      )
      expect((await w.stages(sale.id)).map((s) => s.stage).sort()).toEqual(['after_7', 'due_day'])
    }))

  it('sends 3 days before a due date with the before-due wording', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      await w.activeSale('A-02', { dueOn: w.day(3) })
      await w.turnOn()
      expect(await w.run()).toMatchObject({ sent: 1 })
      expect(w.inbox(ADAEZE)[0]?.text.split('\n')[0]).toBe(
        `Hello Adaeze, instalment 1 of ₦2,479,167.00 for Unit A-02, Victoria Gardens Phase 2 is due on ${dueText(w.day(3))}.`,
      )
    }))

  it('catches a missed stage up within 2 days and not after', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const late = await w.activeSale('A-02', { dueOn: w.day(-2) })
      const tooLate = await w.activeSale('A-03', { dueOn: w.day(-3) })
      await w.turnOn()
      expect(await w.run()).toMatchObject({ sent: 1 })
      expect(await w.stages(late.id)).toEqual([{ rowId: late.rows[0]?.id, stage: 'due_day' }])
      expect(await w.reminders(tooLate.id)).toEqual([])
    }))

  it('covers every overdue and due row of a sale in one message', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { n: 2, dueOn: TODAY })
      await w.turnOn()
      expect(await w.run()).toMatchObject({ sent: 1 })
      const lines = w.inbox(ADAEZE)[0]?.text.split('\n') ?? []
      expect(lines[0]).toMatch(/^Hello Adaeze, ₦2,479,167\.00 for Unit A-02, .* is overdue since /)
      expect(lines[1]).toBe(`Also, instalment 2 of ₦2,479,167.00 is due today, ${dueText(TODAY)}.`)
      // Instalment 1 is 30-odd days overdue (its after_30 stage, or none): only stages due today
      // are recorded, but the message names both rows.
      const [r] = await w.reminders(sale.id)
      expect(r?.facts.rows.map((x) => x.status)).toEqual(['overdue', 'due'])
    }))

  it('writes to a buyer abroad in the plan’s currency with that currency’s account', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      await w.activeSale('A-02', { gbp: true, dueOn: TODAY })
      await w.turnOn()
      await w.run()
      const text = w.inbox(CHIDI)[0]?.text ?? ''
      expect(text.split('\n')[0]).toMatch(
        /^Hello Chidi, instalment 1 of £[\d,]+\.\d{2} for Unit A-02/,
      )
      expect(text).toMatch(
        /Pay £[\d,]+\.\d{2} by foreign transfer to Wema Bank GBP GB29NWBK60161331926819 \(Collections\)\. Payment reference: SUB\d{4,}[A-Z]\./,
      )
      expect(text).not.toContain('₦')
    }))
})

describe('reminders job: what it skips', { timeout: 30_000 }, () => {
  it('skips a paid row, and a sale that is only offered', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const paid = await w.activeSale('A-02', { dueOn: TODAY })
      await w.record(w.tunde.user, paid.id, '2479167.00', { email: false })
      const offered = await w.offer('A-03', w.adaeze.id)
      await w.turnOn()
      await w.run()
      expect(await w.reminders()).toEqual([])
      expect((await w.reminders(offered)).length).toBe(0)
    }))

  it('counts a buyer without an email and sends them nothing', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const noEmail = await createBuyer(tx, w.org, { name: 'Bayo Ade', email: null })
      await createKyc(tx, w.org, noEmail, { savedBy: w.grace.user, status: 'verified' })
      await w.activeSale('A-02', { contactId: noEmail.id, dueOn: TODAY })
      await w.turnOn()
      expect(await w.run()).toMatchObject({ sent: 0, skipped: { noEmail: 1 } })
      expect(await w.reminders()).toEqual([])
    }))

  it('pauses for a promise through its date and sends the day after', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-7) })
      await w.client(w.grace.user).client.sales.calls.log({
        subscriptionId: sale.id,
        outcome: 'promised_to_pay',
        promiseOn: w.day(1),
      })
      await w.turnOn()
      expect(await w.run()).toMatchObject({ sent: 0, skipped: { promised: 1 } })
      expect(await w.run(w.day(1))).toMatchObject({ sent: 0, skipped: { promised: 1 } })
      expect(await w.run(w.day(2))).toMatchObject({ sent: 1 })
    }))

  it('sends nothing for an organization that lost finance, at run time', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      await w.activeSale('A-02', { dueOn: TODAY })
      await w.turnOn()
      await setOverride(tx, w.org, { kind: 'release', key: 'finance', enabled: false })
      expect((await availabilityForOrganization(tx, w.org.id)).has('finance')).toBe(false)
      expect(await w.run()).toBeNull()
      expect(await w.reminders()).toEqual([])
    }))

  it('sends nothing in quiet hours (20:05 or 07:55 Lagos)', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      await w.activeSale('A-02', { dueOn: TODAY })
      await w.turnOn()
      for (const time of ['20:05', '07:55']) {
        const { runReminders } = await import('./run')
        expect(await runReminders(tx, w.mailer, () => at(TODAY, time))).toEqual({
          status: 'quiet_hours',
        })
      }
      expect(await w.reminders()).toEqual([])
      expect(w.mailer.messages).toEqual([])
    }))

  it('never mentions money under review, even with held cash on the sale', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { n: 3, dueOn: TODAY })
      const held = await w.record(w.tunde.user, sale.id, '6000000.00', {
        method: 'cash',
        reference: 'CASH-1',
        email: false,
      })
      expect(held.held).toBe(true)
      await w.turnOn()
      expect(await w.run()).toMatchObject({ sent: 1 })
      const mail = w.inbox(ADAEZE)[0]
      for (const part of [mail?.subject, mail?.text, mail?.html]) {
        expect(tippingOffIn(part ?? '')).toEqual([])
      }
    }))

  it('skips a sale with a receipt reversed for AML review, on its after_7 day too', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-7) })
      await reverseForAml(w, sale.id)
      await w.turnOn()
      expect(await w.run()).toMatchObject({ sent: 0, skipped: { pausedByFinance: 1 } })
      expect(await w.reminders(sale.id)).toEqual([])
      expect(w.mailer.messages).toEqual([])
    }))

  it('stops before the next batch when the switch goes off mid-run', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const first = await w.activeSale('A-02', { dueOn: TODAY })
      const second = await w.activeSale('A-03', { dueOn: TODAY })
      await w.turnOn()
      // Finance turns reminders off while the first batch is being sent.
      const turnsOff = {
        send: w.mailer.send,
        sendBatch: async (m: readonly EmailMessage[]) => {
          await tx
            .update(paymentSettings)
            .set({ remindersOn: false })
            .where(eq(paymentSettings.organizationId, w.org.id))
          return w.mailer.sendBatch(m)
        },
      }
      const out = await onDay(tx, TODAY, () =>
        runReminders(tx, turnsOff, () => at(TODAY), { organizationId: w.org.id, batchSize: 1 }),
      )
      expect(out).toMatchObject({ organizations: [{ sent: 1, stopped: true }] })
      const reminded = [...(await w.reminders(first.id)), ...(await w.reminders(second.id))]
      expect(reminded).toHaveLength(1)
    }))

  it('sends only for organizations with the switch on and finance available', () =>
    withRollback(async (tx) => {
      const a = await remindersWorld(tx)
      const b = await remindersWorld(tx)
      const c = await remindersWorld(tx)
      for (const w of [a, b, c]) await w.activeSale('A-02', { dueOn: TODAY })
      await a.turnOn()
      await c.turnOn()
      await setOverride(tx, c.org, { kind: 'release', key: 'finance', enabled: false })
      const out = await runReminders(tx, a.mailer, () => at(TODAY))
      if (out.status !== 'done') throw new Error('quiet hours')
      const ran = out.organizations.map((o) => o.organizationId)
      expect(ran).toContain(a.org.id)
      expect(ran).not.toContain(b.org.id)
      expect(ran).not.toContain(c.org.id)
      expect(await a.reminders()).toHaveLength(1)
      expect(await b.reminders()).toEqual([])
      expect(await c.reminders()).toEqual([])
    }))
})

describe('reminders job: the promise pause has a cap', { timeout: 30_000 }, () => {
  /** A call logged `ago` days back (replica role: the call guard dates promises from today). */
  async function pastCall(w: RemindersWorld, sub: string, ago: number, promiseIn: number | null) {
    const [s] = await w.tx
      .select({ entityId: subscriptions.entityId, contactId: subscriptions.contactId })
      .from(subscriptions)
      .where(eq(subscriptions.id, sub))
    await w.tx.execute(sql`set local session_replication_role = replica`)
    await w.tx.insert(salesCalls).values({
      organizationId: w.org.id,
      entityId: s?.entityId ?? '',
      subscriptionId: sub,
      contactId: s?.contactId ?? '',
      outcome: promiseIn === null ? 'reached' : 'promised_to_pay',
      promiseOn: promiseIn === null ? null : w.day(-ago + promiseIn),
      loggedByUserId: w.grace.user.id,
      createdAt: at(w.day(-ago), '10:00'),
    })
    await w.tx.execute(sql`set local session_replication_role = origin`)
  }

  it('stops pausing 30 days after the first promise of a run, however many follow', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-7) })
      await backdateReceipts(w, sale.id, 40)
      await pastCall(w, sale.id, 35, 25)
      await pastCall(w, sale.id, 5, 25)
      await w.turnOn()
      expect(await w.run()).toMatchObject({ sent: 1, skipped: { promised: 0 } })
    }))

  it('starts a new run after a payment lands between promises', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-7) })
      await backdateReceipts(w, sale.id, 40)
      await pastCall(w, sale.id, 35, 25)
      await backdatedPayment(w, sale.id, 20)
      await pastCall(w, sale.id, 5, 25)
      await w.turnOn()
      expect(await w.run()).toMatchObject({ sent: 0, skipped: { promised: 1 } })
    }))

  it('starts a new run after a call with another outcome', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-7) })
      await backdateReceipts(w, sale.id, 40)
      await pastCall(w, sale.id, 35, 25)
      await pastCall(w, sale.id, 20, null)
      await pastCall(w, sale.id, 5, 25)
      await w.turnOn()
      expect(await w.run()).toMatchObject({ sent: 0, skipped: { promised: 1 } })
    }))

  it('still shows the promise to staff after the cap (it pauses automatic reminders only)', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-7) })
      await backdateReceipts(w, sale.id, 40)
      await pastCall(w, sale.id, 35, 25)
      await pastCall(w, sale.id, 5, 25)
      const history = await w.client(w.grace.user).client.sales.calls.history({
        subscriptionId: sale.id,
      })
      expect(history.promiseOn).toBe(w.day(20))
    }))

  it('pauses through the 30th day after the first promise, and not the 31st', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const held = await w.activeSale('A-02', { dueOn: w.day(-7) })
      const freed = await w.activeSale('A-03', { dueOn: w.day(-7) })
      for (const [sale, ago] of [
        [held, 30],
        [freed, 31],
      ] as const) {
        await backdateReceipts(w, sale.id, 40)
        await pastCall(w, sale.id, ago, ago + 5)
      }
      await w.turnOn()
      expect(await w.run()).toMatchObject({ sent: 1, skipped: { promised: 1 } })
      expect(await w.reminders(held.id)).toEqual([])
      expect(await w.reminders(freed.id)).toHaveLength(1)
    }))

  it('shows staff the promise in the Send reminder preview, past the cap too', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-7) })
      await backdateReceipts(w, sale.id, 40)
      await pastCall(w, sale.id, 35, 40)
      const preview = await w
        .client(w.grace.user)
        .client.sales.reminders.preview({ subscriptionIds: [sale.id] })
      expect(preview.items[0]).toMatchObject({ skip: null, promiseOn: w.day(5) })
    }))

  it('keeps the run going across a receipt that was reversed (it never counted)', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-7) })
      const reversed = await reverseSmallReceipt(w, sale.id, 'wrong_amount')
      await backdateReceipts(w, sale.id, 40)
      await pastCall(w, sale.id, 35, 25)
      await backdateReceipts(w, sale.id, 20, reversed)
      await pastCall(w, sale.id, 5, 25)
      await w.turnOn()
      expect(await w.run()).toMatchObject({ sent: 1, skipped: { promised: 0 } })
    }))
})

/** Moves receipts on the sale (one, or all) to `ago` days back (replica role). */
async function backdateReceipts(w: RemindersWorld, sub: string, ago: number, id?: string) {
  await w.tx.execute(sql`set local session_replication_role = replica`)
  await w.tx
    .update(receipts)
    .set({ createdAt: at(w.day(-ago), '11:00') })
    .where(
      and(
        eq(receipts.organizationId, w.org.id),
        eq(receipts.subscriptionId, sub),
        id ? eq(receipts.id, id) : undefined,
      ),
    )
  await w.tx.execute(sql`set local session_replication_role = origin`)
}

/** A small receipt on the sale recorded `ago` days back. */
async function backdatedPayment(w: RemindersWorld, sub: string, ago: number) {
  const out = await w.record(w.tunde.user, sub, '1000.00', { email: false, reference: 'PART-1' })
  await backdateReceipts(w, sub, ago, out.receipt.id)
}

describe('reminders job: the amount to send (B1)', { timeout: 30_000 }, () => {
  it('asks for every overdue row and today’s, less what is part-paid, and no future row', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { n: 3, dueOn: TODAY })
      await w.record(w.tunde.user, sale.id, '1000000.00', { email: false })
      await w.turnOn()
      expect(await w.run()).toMatchObject({ sent: 1 })
      // Three instalments of ₦2,479,167.00 due by today, ₦1,000,000.00 of the first paid.
      const [r] = await w.reminders(sale.id)
      expect(r?.facts).toMatchObject({ amountToSend: '6437501.00' })
      expect(w.inbox(ADAEZE)[0]?.text).toContain('Pay ₦6,437,501.00 to Wema Bank 0123456789')
    }))
})
