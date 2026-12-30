import { creditNoteSnapshot, lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { WhtCreditNoteDocument } from '@/documents/pdf/wht-credit-note'
import { createMemoryTransport } from '@/email/transports/memory'
import { settle } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'
import { pdfText } from '@/test/pdf-text'
import { clientAs } from '@/test/router-client'
import { approveAs } from '../bills/bills.approve.test-world'
import { BUA_TIN, PAID_ON, payAs, payInput } from '../bills/bills.pay.test-world'
import { drainOrganization, drainsSettled, emailCreditNotes } from './credit-note-send'
import {
  askRemittanceReversal,
  type RemittedWorld,
  remittedWorld,
} from './taxes.reversal.test-world'
import { ADE_TAX_ID, accountBill, creditNotes, ogunKey, remitAs, remitIn } from './taxes.test-world'

// Attack tests, decision 0086: the cancellation email through the real drain (not hand-marked
// notes), a person's tax ID, and another organization reaching a reversed remittance.

const T = { timeout: 120_000 }
const CANCELLED = 'wht_credit_note_cancelled'

const giveEmails = (tx: DbOrTx, w: RemittedWorld, ids: string[]) =>
  Promise.all(
    ids.map((id, i) =>
      tx.execute(sql`update contacts set email = ${`vendor${i}@vendor.example`}
        where organization_id = ${w.org.id} and id = ${id}`),
    ),
  )

async function emailAndDrain(tx: DbOrTx, w: RemittedWorld, remittanceId: string) {
  await emailCreditNotes(await w.ctx(), { remittanceId })
  const mailer = createMemoryTransport()
  await drainOrganization({ db: tx, storage: w.storage, mailer }, w.org.id)
  return mailer.messages
}

async function reverseAndCollect(tx: DbOrTx, w: RemittedWorld, remittanceId: string) {
  const { requestId } = await askRemittanceReversal(tx, w, remittanceId)
  const out = await approveAs(await w.ctx(w.org.owner), requestId)
  await settle(tx)
  return out.emails.filter((e) => e.tag === CANCELLED)
}

describe('the cancellation email', () => {
  it('goes only to the vendor the drain really emailed', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await giveEmails(tx, w, [w.bua.id])
      expect(await emailAndDrain(tx, w, w.remittanceId)).toHaveLength(1)
      // Lagos Roofing gets an address only afterwards: never emailed, so never told.
      await tx.execute(sql`update contacts set email = 'late@vendor.example'
        where id = ${w.roofing.id}`)

      const told = await reverseAndCollect(tx, w, w.remittanceId)

      expect(told.map((e) => e.to)).toEqual(['vendor0@vendor.example'])
    }),
  )

  it('lists both of one vendor’s notes in one email', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      // A second Lagos Roofing payment, remitted on its own: two notes for one vendor need one
      // remittance, so the first is reversed and the period recorded again.
      const billId = await accountBill(tx, w, {
        number: 'LRC-TWO',
        total: '1000000.00',
        vendorId: w.roofing.id,
      })
      await payAs(tx, w, await payInput(w, billId, '1000000.00', { paidOn: PAID_ON }), PAID_ON)
      await reverseAndCollect(tx, w, w.remittanceId)
      const next = await remitAs(
        tx,
        w,
        remitIn(w, { paidOn: PAID_ON, expectedAmount: '912000.00', expectedCount: 3 }),
        lagosTodayIso(),
      )
      await giveEmails(tx, w, [w.roofing.id])
      await emailAndDrain(tx, w, next.remittanceId)

      const told = await reverseAndCollect(tx, w, next.remittanceId)

      expect(told).toHaveLength(1)
      expect(told[0]?.subject).toBe(`Withholding tax credit notes cancelled · ${w.victoria.name}`)
      const numbers = (await creditNotes(tx, w.org.id, next.remittanceId))
        .filter((n) => n.vendor_id === w.roofing.id)
        .map((n) => `WHT-CN-000${n.number}`)
      expect(numbers).toHaveLength(2)
      for (const n of numbers) expect(told[0]?.text).toContain(n)
    }),
  )

  it(
    'never carries a person’s tax ID in the email, the cancelled PDF, the request or audit',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await remittedWorld(tx, { ade: true })
        const today = lagosTodayIso()
        const ogun = await remitAs(
          tx,
          w,
          remitIn(w, {
            ...ogunKey(w),
            paidOn: today,
            expectedAmount: '40000.00',
            expectedCount: 1,
          }),
          today,
        )
        await giveEmails(tx, w, [w.roofer.id])
        expect(await emailAndDrain(tx, w, ogun.remittanceId)).toHaveLength(1)

        const told = await reverseAndCollect(tx, w, ogun.remittanceId)

        expect(told).toHaveLength(1)
        const mail = `${told[0]?.subject} ${told[0]?.text} ${told[0]?.html}`
        for (const secret of [ADE_TAX_ID, BUA_TIN, '4821', 'TIN ']) {
          expect(mail).not.toContain(secret)
        }
        const [note] = await creditNotes(tx, w.org.id, ogun.remittanceId)
        const pdf = pdfText(
          createElement(WhtCreditNoteDocument, {
            snapshot: creditNoteSnapshot.parse(note?.snapshot),
            logo: null,
            cancelled: { cancelledOn: today },
          }),
        )
        expect(pdf).toContain('••••4821')
        expect(pdf).not.toContain(ADE_TAX_ID)
        const stored = await tx.execute<{ everything: string }>(sql`
        select coalesce(string_agg(x, ' '), '') as everything from (
          select coalesce(metadata::text, '') || coalesce(after::text, '') as x
          from audit_events where organization_id = ${w.org.id}
          union all
          select summary::text || payload::text from approval_requests
          where organization_id = ${w.org.id}
        ) t`)
        expect(stored.rows[0]?.everything).not.toContain(ADE_TAX_ID)
        expect(stored.rows[0]?.everything).not.toContain(ADE_TAX_ID.replaceAll('-', ''))
      }),
  )

  it('is sent by the router after the approving request answers', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await giveEmails(tx, w, [w.bua.id])
      await emailAndDrain(tx, w, w.remittanceId)
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      const { client, mailer } = clientAs(tx, w.org.owner, { storage: w.storage })

      await client.approvals.decide({ requestId, decision: 'approve' })
      await drainsSettled()

      expect(mailer.messages.filter((m) => m.tag === CANCELLED).map((m) => m.to)).toEqual([
        'vendor0@vendor.example',
      ])
    }),
  )
})

describe('another organization and a reversed remittance', () => {
  it('cannot list, download, email or ask about its notes', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const [first] = (
        await w
          .client()
          .finance.taxes.creditNotes({ remittanceId: w.remittanceId, page: 1, pageSize: 25 })
      ).items
      await reverseAndCollect(tx, w, w.remittanceId)
      await w.client().finance.taxes.creditNoteDownload({ id: first?.id ?? '' })
      const other = await createOrganization(tx)
      const theirs = w.client(other.owner).finance.taxes
      const remittanceId = w.remittanceId

      for (const call of [
        () => theirs.creditNotes({ remittanceId, page: 1, pageSize: 25 }),
        () => theirs.creditNoteDownload({ id: first?.id ?? '' }),
        () => theirs.emailCreditNotes({ remittanceId }),
        () => theirs.reverseRemittance({ remittanceId, reason: 'Not mine to reverse.' }),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
    }),
  )
})
