import { addDays } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, files, subscriptions } from '@/db/schema'
import { StatementDocument } from '@/documents/pdf/statement'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createBuyer, createMember } from '@/test/factories'
import { pdfText } from '@/test/pdf-text'
import { TIPPING_OFF } from '@/test/tipping-off'
import { scheduleOf } from '../money-read'
import { importOpeningPositions } from '../opening-positions'
import { AS_AT, TODAY as IMPORT_TODAY, importedWorld } from '../opening-positions.test-world'
import { DEPOSIT, receiptsWorld } from '../receipts.test-world'
import { statementSnapshot } from './statement-snapshot'

// The statement of account (Sales slice 7 plan §8): drawn when asked for Sales view or Finance
// view, never stored, audited per issue; every row and receipt, held cash as "receipt to follow"
// with no AML word in the PDF or the email, the plan's currency and account, the opening line,
// emailed to the sale's buyer only; scope and permissions.

type W = Awaited<ReturnType<typeof receiptsWorld>>

async function issued(tx: DbOrTx, organizationId: string) {
  return tx
    .select({
      actor: auditEvents.actorName,
      target: auditEvents.targetLabel,
      meta: auditEvents.metadata,
    })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, organizationId),
        eq(auditEvents.action, 'finance.statement.issued'),
      ),
    )
}

/** Adaeze's A-02: ₦10,000,000 counted, ₦1,000,000 reversed, ₦6,000,000 cash held. */
async function mixedSale(w: W) {
  await w.reverseRule()
  const sub = await w.offer('A-02', w.adaeze.id)
  const counted = await w.record(w.tunde.user, sub, '10000000.00')
  const wrong = await w.record(w.tunde.user, sub, '1000000.00', { reference: 'WRONG-1' })
  const asked = await w.client(w.tunde.user).client.finance.receipts.reverse({
    id: wrong.receipt.id,
    reason: 'wrong_amount',
    note: 'Counted twice',
  })
  if (asked.status !== 'pending') throw new Error('expected pending')
  await w.client(w.aisha.user).client.approvals.decide({
    requestId: asked.requestId,
    decision: 'approve',
  })
  const held = await w.record(w.tunde.user, sub, '6000000.00', { method: 'cash' })
  if (!held.held) throw new Error('expected held cash')
  return { sub, counted, wrong, held }
}

const ctxOf = (w: W, user = w.grace.user) => w.ctxOf(user)

describe('statement of account', () => {
  it('draws the PDF for Sales and for Finance, audits each issue and stores nothing', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      await w.record(w.tunde.user, sub, DEPOSIT)
      const before = await tx.select().from(files).where(eq(files.organizationId, w.org.id))
      const [s] = await tx.select().from(subscriptions).where(eq(subscriptions.id, sub))
      const ref = `SUB-${String(s?.number).padStart(4, '0')}`
      for (const user of [w.grace.user, w.aisha.user, w.viewer.user]) {
        const pdf = await w.client(user).client.finance.statements.pdf({ subscriptionId: sub })
        expect(pdf).toBeInstanceOf(File)
        expect(pdf.type).toBe('application/pdf')
        expect(pdf.name).toBe(`${ref} statement ${TODAY}.pdf`)
        expect(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
      }
      expect(await tx.select().from(files).where(eq(files.organizationId, w.org.id))).toEqual(
        before,
      )
      const events = await issued(tx, w.org.id)
      expect(events.map((e) => e.actor)).toEqual(['Grace Umeh', 'Aisha Bello', 'Tobi Adams'])
      for (const e of events) {
        expect(e).toMatchObject({
          target: ref,
          meta: { asAt: TODAY, delivery: 'download', entityId: w.victoria.id, projectId: w.vg.id },
        })
      }
    }))

  it('reads every row and receipt, a reversal dated, held cash to follow, overdue as at the day', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const { sub, counted, wrong } = await mixedSale(w)
      const [s] = await tx.select().from(subscriptions).where(eq(subscriptions.id, sub))
      if (!s) throw new Error('missing')
      const later = addDays(s.offerValidUntil, 5)
      const snap = await statementSnapshot(await ctxOf(w), sub, later)
      expect(snap.receipts).toEqual([
        {
          number: counted.receipt.number,
          receivedOn: TODAY,
          method: 'bank_transfer',
          amount: '10000000.00',
          state: 'counted',
          reversedOn: null,
        },
        {
          number: wrong.receipt.number,
          receivedOn: TODAY,
          method: 'bank_transfer',
          amount: '1000000.00',
          state: 'reversed',
          reversedOn: TODAY,
        },
        {
          number: null,
          receivedOn: TODAY,
          method: 'cash',
          amount: '6000000.00',
          state: 'to_follow',
          reversedOn: null,
        },
      ])
      expect(snap.schedule).toHaveLength((await scheduleOf(tx, w.org.id, sub, later)).length)
      expect(snap.schedule[0]).toMatchObject({
        label: 'Deposit',
        amount: DEPOSIT,
        // Held cash is allocated like any receipt (it stays out of Sales' allocation threshold only).
        paid: '16000000.00',
        status: 'overdue',
      })
      // Held cash counts on the balance at once (spec *Large cash*).
      expect(snap.summary).toMatchObject({
        contractTotal: '85000000.00',
        received: '16000000.00',
        balance: '69000000.00',
        overdue: { amount: '9500000.00', since: s.offerValidUntil, days: 5, rows: 1 },
      })
      expect(snap.saleStatus).toBe('offered')
      expect(snap.buyer).toEqual({
        name: 'Adaeze Okonkwo',
        address: '14 Bourdillon Road, Ikoyi, Lagos',
      })
      expect(snap.paymentInstructions.accounts.map((a) => a.bankName)).toEqual(['Wema Bank'])
      const text = pdfText(createElement(StatementDocument, { snapshot: snap, logo: null }))
      expect(text).toContain('Payment received · receipt to follow')
      expect(text).toContain(`${wrong.receipt.number} · Reversed`)
      for (const word of TIPPING_OFF) expect(text, String(word)).not.toMatch(word)
    }))

  it('prints a GBP plan in GBP with its rate and the GBP account only', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      const snap = await statementSnapshot(await ctxOf(w), sub, TODAY)
      expect(snap.currency).toBe('GBP')
      expect(snap.fx).toEqual({ rate: '1960.000000', source: 'cbn_official', date: TODAY })
      expect(snap.paymentInstructions.accounts).toEqual([
        {
          bankName: 'Wema Bank GBP',
          accountName: 'Collections',
          accountNumber: 'GB29NWBK60161331926819',
        },
      ])
      expect(pdfText(createElement(StatementDocument, { snapshot: snap, logo: null }))).toMatch(
        /£[\d,]+\.\d{2}/,
      )
    }))

  it('shows an imported sale’s opening position as its paid-to-date line', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const sale = await w.sale()
      await importOpeningPositions(
        tx,
        w.ctx,
        w.job.id,
        [
          {
            subscriptionId: sale.subscriptionId,
            amount: '30000000.00',
            currency: 'NGN',
            asAt: AS_AT,
          },
        ],
        { today: IMPORT_TODAY },
      )
      const ctx = await w.ctxOf(w.aisha.user)
      const snap = await statementSnapshot(ctx, sale.subscriptionId, IMPORT_TODAY)
      expect(snap.opening).toEqual({ amount: '30000000.00', asAt: AS_AT })
      expect(snap.receipts).toEqual([])
      expect(snap.summary.received).toBe('30000000.00')
      expect(snap.summary.overdue).not.toBeNull()
    }))

  it('emails the statement to the sale’s buyer only, with the PDF, and no AML words', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const { sub } = await mixedSale(w)
      const { client, mailer } = w.client(w.grace.user)
      expect(await client.finance.statements.email({ subscriptionId: sub })).toEqual({
        emailed: 'sent',
      })
      expect(mailer.messages).toHaveLength(1)
      const [m] = mailer.messages
      expect(m).toMatchObject({
        to: 'adaeze.okonkwo@example.com',
        tag: 'statement',
        fromName: 'Victoria Gardens Dev. Ltd',
      })
      expect(m?.attachments?.map((a) => a.contentType)).toEqual(['application/pdf'])
      for (const word of TIPPING_OFF) {
        expect(m?.text, String(word)).not.toMatch(word)
        expect(m?.html, String(word)).not.toMatch(word)
        expect(m?.subject, String(word)).not.toMatch(word)
      }
      expect((await issued(tx, w.org.id)).map((e) => e.meta)).toMatchObject([
        { asAt: TODAY, delivery: 'email' },
      ])
    }))

  it('refuses to email a buyer with no email address, and sends nothing', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const femi = await createBuyer(tx, w.org, { name: 'Femi Adebayo' })
      const sub = await w.offer('A-03', femi.id)
      const { client, mailer } = w.client(w.grace.user)
      await expect(client.finance.statements.email({ subscriptionId: sub })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'no_email' },
      })
      expect(mailer.messages).toEqual([])
      expect(await issued(tx, w.org.id)).toEqual([])
    }))

  it('refuses a member with neither Sales nor Finance view, and hides another company’s sale', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const hr = await createMember(tx, w.org, { role: 'hr' })
      for (const call of [
        () => w.client(hr.user).client.finance.statements.pdf({ subscriptionId: sub }),
        () => w.client(hr.user).client.finance.statements.email({ subscriptionId: sub }),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN' })
      }
      const parkview = await createMember(tx, w.org, { role: 'admin', entityIds: [w.parkview.id] })
      const { client, mailer } = w.client(parkview.user)
      await expect(client.finance.statements.pdf({ subscriptionId: sub })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(client.finance.statements.email({ subscriptionId: sub })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      expect(mailer.messages).toEqual([])
      expect(await issued(tx, w.org.id)).toEqual([])
    }))
})
