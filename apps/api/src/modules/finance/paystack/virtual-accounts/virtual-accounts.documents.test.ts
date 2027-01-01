import {
  type LetterOfOfferSnapshot,
  PAYSTACK_PROCESSOR_NOTICE_LINE,
  REMINDER_FACTS_VERSION,
  type ReminderFacts,
  reminderMessage,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { LetterOfOfferDocument } from '@/documents/pdf/letter-of-offer'
import { StatementDocument } from '@/documents/pdf/statement'
import { newScheduleEmail } from '@/email/templates/new-schedule'
import { env } from '@/env'
import { paymentInstructions } from '@/modules/payments/payment-instructions'
import {
  ownAccountOf,
  reminderAccount,
  virtualAccountsOf,
} from '@/modules/payments/reminders/reminder-facts'
import { loadStatement } from '@/modules/payments/statement/statement-snapshot'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor, setOverride } from '@/test/factories'
import { letterOfOfferFixture, statementFixture } from '@/test/letter-snapshots'
import { pdfText } from '@/test/pdf-text'
import { vaOf, vaWorld } from './virtual-accounts.test-world'

// Documents (plan §2 rule 13, §5 "Documents"; decision 0088): the buyer's own account leads new
// letters, statements, reminders and the new-schedule email only while it can receive money,
// with the processor notice (plan §13 Q1); issued letters and stored snapshots never change.

/** Adaeze (A-02, naira) and Chidi (C-02 naira, A-03 pounds) with their accounts made. */
async function assigned(tx: Parameters<Parameters<typeof withRollback>[0]>[0]) {
  const w = await vaWorld(tx)
  const adaezeSale = await w.sell('A-02', w.adaeze.id)
  await w.sell('C-02', w.chidi.id)
  const chidiPounds = await w.sell('A-03', w.chidi.id, { fx: { rate: '2000.00' } })
  const connectionId = await w.connect()
  await w.seed()
  expect(await w.run()).toMatchObject({ assigned: 2 })
  const own = await vaOf(tx, w.org.id, w.adaeze.id)
  return { w, adaezeSale, chidiPounds, connectionId, number: own?.account_number ?? '' }
}

describe('the buyer’s own account on documents', { timeout: 120_000 }, () => {
  it('follows the company’s bank accounts in a naira sale’s payment instructions (B1)', () =>
    withRollback(async (tx) => {
      const { w, number } = await assigned(tx)
      const p = await paymentInstructions(
        tx,
        { organizationId: w.org.id },
        { entityId: w.victoria.id, currency: 'NGN', number: 1, contactId: w.adaeze.id },
      )
      expect(p.missing).toBe(false)
      expect(p.accounts[0]).toMatchObject({ bankName: 'Wema Bank', accountNumber: '0123456789' })
      expect(p.accounts[0]).not.toHaveProperty('kind')
      expect(p.accounts[1]).toEqual({
        bankName: 'Test Bank',
        accountName: 'VENTO/ADAEZE OKONKWO',
        accountNumber: number,
        kind: 'virtual',
      })
      expect(p.narration).toBe(
        'Payment reference: SUB0001R. Put it in the narration, so we can find your payment.',
      )
    }))

  it('is never on a foreign-currency sale', () =>
    withRollback(async (tx) => {
      const { w } = await assigned(tx)
      const p = await paymentInstructions(
        tx,
        { organizationId: w.org.id },
        { entityId: w.victoria.id, currency: 'GBP', number: 2, contactId: w.chidi.id },
      )
      expect(p.accounts.some((a) => a.kind === 'virtual')).toBe(false)
    }))

  it('is not shown while it is still pending, nor once the connection is disconnected', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      await w.sell('A-02', w.adaeze.id)
      const id = await w.connect()
      await w.seed()
      const sale = { entityId: w.victoria.id, currency: 'NGN', number: 1, contactId: w.adaeze.id }
      const first = (await paymentInstructions(tx, { organizationId: w.org.id }, sale)).accounts
      expect(first.some((a) => a.kind === 'virtual')).toBe(false)
      await w.run()
      const second = (await paymentInstructions(tx, { organizationId: w.org.id }, sale)).accounts
      expect(second.at(-1)?.kind).toBe('virtual')
      await tx.execute(sql`update paystack_connections set status = 'disconnected',
        ended_at = now() where id = ${id}`)
      const third = (await paymentInstructions(tx, { organizationId: w.org.id }, sale)).accounts
      expect(third.some((a) => a.kind === 'virtual')).toBe(false)
    }))

  it('is not shown once retired', () =>
    withRollback(async (tx) => {
      const { w } = await assigned(tx)
      await tx.execute(sql`update virtual_accounts set status = 'retired', retired_at = now(),
        retired_reason = 'account_changed' where organization_id = ${w.org.id}`)
      const p = await paymentInstructions(
        tx,
        { organizationId: w.org.id },
        { entityId: w.victoria.id, currency: 'NGN', number: 1, contactId: w.adaeze.id },
      )
      expect(p.accounts.some((a) => a.kind === 'virtual')).toBe(false)
    }))

  it('prints a test-mode account where live keys are off, and never where they are on', () =>
    withRollback(async (tx) => {
      const { w } = await assigned(tx)
      const sale = { entityId: w.victoria.id, currency: 'NGN', number: 1, contactId: w.adaeze.id }
      const ctx = { organizationId: w.org.id }
      expect((await paymentInstructions(tx, ctx, sale)).accounts.at(-1)?.kind).toBe('virtual')
      expect(
        (await paymentInstructions(tx, ctx, sale, { liveKeys: true })).accounts.at(-1)?.kind,
      ).toBeUndefined()
      // The default follows PAYSTACK_LIVE_KEYS.
      const was = env.PAYSTACK_LIVE_KEYS
      env.PAYSTACK_LIVE_KEYS = 'on'
      try {
        expect((await paymentInstructions(tx, ctx, sale)).accounts.at(-1)?.kind).toBeUndefined()
      } finally {
        env.PAYSTACK_LIVE_KEYS = was
      }
    }))

  it('leaves a brand-new buyer’s first letter with the bank accounts, unchanged afterwards', () =>
    withRollback(async (tx) => {
      const { w, adaezeSale } = await assigned(tx)
      const letters = await tx.execute<{ snapshot: LetterOfOfferSnapshot }>(sql`
        select snapshot from sales_documents
        where organization_id = ${w.org.id} and subscription_id = ${adaezeSale}`)
      expect(letters.rows.length).toBeGreaterThan(0)
      for (const l of letters.rows) {
        expect(l.snapshot.paymentInstructions.accounts.some((a) => a.kind === 'virtual')).toBe(
          false,
        )
      }
    }))

  it('follows the bank account on the statement of account, with the processor notice', () =>
    withRollback(async (tx) => {
      const { w, adaezeSale, number } = await assigned(tx)
      const ctx = await contextFor(tx, w.tunde.user, w.org)
      const { snapshot } = await loadStatement(ctx, adaezeSale, TODAY)
      expect(snapshot.paymentInstructions.accounts.at(-1)).toMatchObject({
        kind: 'virtual',
        accountNumber: number,
      })
      const text = pdfText(createElement(StatementDocument, { snapshot, logo: null }))
      const at = (words: string) => text.indexOf(words)
      expect(at('0123456789')).toBeGreaterThan(-1)
      expect(at('0123456789')).toBeLessThan(at('Or use your own account for payments'))
      expect(at('Or use your own account for payments')).toBeLessThan(at(number))
      expect(text).toContain('Transfers to it are matched to you.')
      expect(text).toContain(PAYSTACK_PROCESSOR_NOTICE_LINE)
      expect(text).not.toContain('Or pay to')
      expect(text).toContain('Payment reference: SUB')
    }))
})

describe('drawing the buyer’s own account', () => {
  const own = {
    bankName: 'Wema Bank',
    accountName: 'VICTORIA GARDENS/ADAEZE OKONKWO',
    accountNumber: '9930000737',
    kind: 'virtual' as const,
  }

  it('draws a stored letter without one exactly as before the slice', () => {
    const before = {
      ...letterOfOfferFixture,
      paymentInstructions: {
        accounts: [
          { bankName: 'Zenith Bank', accountName: 'Collections', accountNumber: '1012345678' },
        ],
        narration: 'Use SUB-0098 as the narration.',
        missing: false,
      },
    }
    const text = pdfText(
      createElement(LetterOfOfferDocument, { snapshot: before, logo: null, isVoid: false }),
    )
    expect(text).toContain('Zenith Bank')
    expect(text).not.toContain('Your own account for payments')
    expect(text).not.toContain('Paystack')
    expect(text).not.toContain('Or pay to')
  })

  it('draws a letter stored before B1 as issued: it leads, the bank accounts under "Or pay to"', () => {
    const s = {
      ...letterOfOfferFixture,
      paymentInstructions: {
        accounts: [
          own,
          { bankName: 'Zenith Bank', accountName: 'Collections', accountNumber: '1012345678' },
        ],
        narration: 'Use SUB-0098 as the narration.',
        missing: false,
      },
    }
    const text = pdfText(
      createElement(LetterOfOfferDocument, { snapshot: s, logo: null, isVoid: false }),
    )
    const at = (words: string) => text.indexOf(words)
    expect(at('Your own account for payments')).toBeGreaterThan(-1)
    expect(at('9930000737')).toBeLessThan(at('Or pay to'))
    expect(at('Or pay to')).toBeLessThan(at('1012345678'))
    expect(text).toContain(PAYSTACK_PROCESSOR_NOTICE_LINE)
  })

  it('draws a B1 letter bank first, with the amount to send and the reference (0091)', () => {
    const s = {
      ...letterOfOfferFixture,
      paymentInstructions: {
        accounts: [
          { bankName: 'Zenith Bank', accountName: 'Collections', accountNumber: '1012345678' },
          own,
        ],
        narration:
          'Payment reference: SUB0098Y. Put it in the narration, so we can find your payment.',
        missing: false,
        reference: 'SUB0098Y',
        amountToSend: '2450000.00',
      },
    }
    const text = pdfText(
      createElement(LetterOfOfferDocument, { snapshot: s, logo: null, isVoid: false }),
    )
    const at = (words: string) => text.indexOf(words)
    expect(at('Amount to send: ₦2,450,000.00')).toBeGreaterThan(-1)
    expect(at('Amount to send')).toBeLessThan(at('1012345678'))
    expect(at('1012345678')).toBeLessThan(at('Or use your own account for payments'))
    expect(at('Or use your own account for payments')).toBeLessThan(at('9930000737'))
    expect(text).toContain('Payment reference: SUB0098Y.')
    expect(text).not.toContain('Or pay to')
  })

  it('says it in the reminder, without a narration, with the processor notice', () => {
    const facts: ReminderFacts = {
      version: REMINDER_FACTS_VERSION,
      wording: 'before_due',
      subscriptionNumber: 'SUB-0001',
      unitNumber: 'A-02',
      projectName: 'Victoria Gardens Phase 2',
      companyName: 'Victoria Gardens Dev. Ltd',
      currency: 'NGN',
      rows: [
        {
          id: '01900000-0000-7000-8000-000000000001',
          label: 'Instalment 3',
          dueOn: '2027-02-01',
          owing: '2479167.00',
          status: 'due',
        },
      ],
      overdue: null,
      account: {
        bankName: own.bankName,
        accountNumber: own.accountNumber,
        accountName: own.accountName,
        virtual: true,
      },
      narration: 'SUB-0001',
    }
    const { lines } = reminderMessage(
      {
        facts,
        buyerName: 'Adaeze Okonkwo',
        buyerKind: 'individual',
        organizationName: 'Vento Homes',
        replies: false,
      },
      '2027-01-20',
    )
    expect(lines).toContain(
      `Your own account for payments: Wema Bank · 9930000737 · VICTORIA GARDENS/ADAEZE OKONKWO. Transfers to it are matched to you. ${PAYSTACK_PROCESSOR_NOTICE_LINE}`,
    )
    expect(lines.join(' ')).not.toContain('narration')
  })

  it('says it in the new-schedule email', () => {
    const statement = {
      ...statementFixture(),
      paymentInstructions: { accounts: [own], narration: 'x', missing: false },
    }
    const email = newScheduleEmail({
      statement,
      totals: {
        balance: '10000000.00',
        months: 4,
        regular: '2500000.00',
        firstDueOn: '2027-02-01',
        last: '2500000.00',
        lastDueOn: '2027-05-01',
      },
      callName: 'Tunde',
    })
    expect(email.text).toContain('Your own account for payments: Wema Bank · 9930000737')
    expect(email.text).toContain(PAYSTACK_PROCESSOR_NOTICE_LINE)
  })
})

describe('the reminder batch', { timeout: 120_000 }, () => {
  it('looks up the batch’s own accounts once, and nothing per sale', () =>
    withRollback(async (tx) => {
      const { w, number } = await assigned(tx)
      const sales = [
        { entityId: w.victoria.id, contactId: w.adaeze.id, currency: 'NGN' as const },
        { entityId: w.victoria.id, contactId: w.chidi.id, currency: 'GBP' as const },
      ]
      const virtuals = await virtualAccountsOf(tx, w.org.id, sales)
      expect(virtuals.size).toBe(1)
      // With the batch's map, the buyer's own account needs no database at all.
      const sale = sales[0] as (typeof sales)[number]
      expect(ownAccountOf(sale, virtuals)).toEqual({
        bankName: 'Test Bank',
        accountName: 'VENTO/ADAEZE OKONKWO',
        accountNumber: number,
      })
      expect(ownAccountOf(sales[1] as (typeof sales)[number], virtuals)).toBeUndefined()
    }))
})

// Plan §1: the buyer's own account rides the `finance.paystack` flag. Off for the organization,
// every new document goes back to the company's bank accounts; on, as above.
describe('with finance.paystack turned off', { timeout: 120_000 }, () => {
  it('a new letter shows the bank accounts only, as before the slice', () =>
    withRollback(async (tx) => {
      const { w } = await assigned(tx)
      // As letters.ts asks for a letter of offer's payment instructions.
      const letter = () =>
        paymentInstructions(
          tx,
          { organizationId: w.org.id },
          { entityId: w.victoria.id, currency: 'NGN', number: 1, contactId: w.adaeze.id },
        )
      expect((await letter()).accounts.at(-1)?.kind).toBe('virtual')
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      const p = await letter()
      expect(p.accounts.some((a) => a.kind === 'virtual')).toBe(false)
      expect(p.accounts).toEqual([
        expect.objectContaining({ bankName: 'Wema Bank', accountNumber: '0123456789' }),
      ])
      expect(p.missing).toBe(false)
    }))

  it('a statement leads with the bank accounts and no processor notice', () =>
    withRollback(async (tx) => {
      const { w, adaezeSale, number } = await assigned(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      const ctx = await contextFor(tx, w.tunde.user, w.org)
      const { snapshot } = await loadStatement(ctx, adaezeSale, TODAY)
      expect(snapshot.paymentInstructions.accounts.some((a) => a.kind === 'virtual')).toBe(false)
      expect(snapshot.paymentInstructions.accounts[0]).toMatchObject({ bankName: 'Wema Bank' })
      const text = pdfText(createElement(StatementDocument, { snapshot, logo: null }))
      expect(text).not.toContain('Your own account for payments')
      expect(text).not.toContain(PAYSTACK_PROCESSOR_NOTICE_LINE)
      expect(text).not.toContain(number)
      expect(text).toContain('0123456789')
    }))

  it('a reminder batch finds no own accounts, so reminders give the bank account', () =>
    withRollback(async (tx) => {
      const { w } = await assigned(tx)
      const sales = [{ entityId: w.victoria.id, contactId: w.adaeze.id, currency: 'NGN' as const }]
      expect((await virtualAccountsOf(tx, w.org.id, sales)).size).toBe(1)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      const virtuals = await virtualAccountsOf(tx, w.org.id, sales)
      expect(virtuals.size).toBe(0)
      const sale = sales[0] as (typeof sales)[number]
      expect(ownAccountOf(sale, virtuals)).toBeUndefined()
      const account = await reminderAccount(tx, { ...sale, organizationId: w.org.id }, new Map())
      expect(account).toMatchObject({ bankName: 'Wema Bank', accountNumber: '0123456789' })
      expect(account).not.toHaveProperty('virtual', true)
    }))

  it('turned back on, the accounts print again', () =>
    withRollback(async (tx) => {
      const { w, number } = await assigned(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      await tx.execute(sql`update organization_overrides set enabled = true
        where organization_id = ${w.org.id} and key = 'finance.paystack'`)
      const p = await paymentInstructions(
        tx,
        { organizationId: w.org.id },
        { entityId: w.victoria.id, currency: 'NGN', number: 1, contactId: w.adaeze.id },
      )
      expect(p.accounts.at(-1)).toMatchObject({ kind: 'virtual', accountNumber: number })
    }))
})
