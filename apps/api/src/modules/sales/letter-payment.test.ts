import { letterOfOfferSnapshot, paymentReference } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { salesDocuments, subscriptions } from '@/db/schema'
import { LetterOfOfferDocument } from '@/documents/pdf/letter-of-offer'
import { letterOfOfferEmail } from '@/email/templates/letter-of-offer'
import type { Tx } from '@/modules/finance/statements/statements.gaps.test-world'
import { DEPOSIT, receiptsWorld } from '@/modules/payments/receipts.test-world'
import { withRollback } from '@/test/db'
import { pdfText } from '@/test/pdf-text'

// Three ways to get paid, B1: what a new letter of offer stores and prints about paying.

const T = { timeout: 60_000 }

async function letterOf(tx: Tx, organizationId: string, subscriptionId: string) {
  const [doc] = await tx
    .select({ snapshot: salesDocuments.snapshot })
    .from(salesDocuments)
    .where(
      and(
        eq(salesDocuments.organizationId, organizationId),
        eq(salesDocuments.subscriptionId, subscriptionId),
      ),
    )
  const [sale] = await tx
    .select({ number: subscriptions.number })
    .from(subscriptions)
    .where(eq(subscriptions.id, subscriptionId))
  const snapshot = letterOfOfferSnapshot.parse(doc?.snapshot)
  return {
    snapshot,
    pay: snapshot.paymentInstructions,
    reference: paymentReference(sale?.number ?? 0),
    text: pdfText(createElement(LetterOfOfferDocument, { snapshot, logo: null, isVoid: false })),
  }
}

describe('a new letter of offer: how to pay', T, () => {
  it('asks for the deposit into the company’s own account, with the reference', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const l = await letterOf(tx, w.org.id, await w.offer('A-02', w.adaeze.id))
      expect(l.pay).toMatchObject({ reference: l.reference, amountToSend: DEPOSIT })
      // Never another company's account, nor another currency's.
      expect(l.pay.accounts.map((a) => a.accountNumber)).toEqual(['0123456789'])
      expect(l.text).toContain('Amount to send: ₦25,500,000.00')
      expect(l.text).toContain(`Payment reference: ${l.reference}.`)
      expect(letterOfOfferEmail(l.snapshot).text).toContain(`Payment reference: ${l.reference}.`)
    }))

  it('asks for a pound sale’s deposit in pounds, into the pound account only', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sale = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      const l = await letterOf(tx, w.org.id, sale)
      expect(l.pay.accounts.map((a) => a.accountNumber)).toEqual(['GB29NWBK60161331926819'])
      expect(l.pay.amountToSend).toBe(l.snapshot.deposit.amount)
      expect(l.text).toMatch(/Amount to send: £[\d,]+\.\d{2}/)
    }))

  it('says details will follow, with no amount, when the company has no account to show', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      await tx.execute(sql`update collection_accounts set show_on_letters = false
        where organization_id = ${w.org.id}`)
      const l = await letterOf(tx, w.org.id, await w.offer('A-02', w.adaeze.id))
      expect(l.pay).toMatchObject({ accounts: [], missing: true })
      expect(l.text).toContain('Payment details will follow from our finance team.')
      expect(l.text).not.toContain('Amount to send')
      const email = letterOfOfferEmail(l.snapshot).text
      expect(email).not.toContain('Payment reference')
    }))
})
