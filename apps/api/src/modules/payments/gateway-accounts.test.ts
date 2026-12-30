import { GATEWAY_ACCOUNT_MESSAGE } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { isGuardViolation } from '@/lib/errors'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createGatewayAccount } from '@/test/factories'
import { paymentInstructions } from './payment-instructions'
import { DEPOSIT, type ReceiptsWorld } from './receipts.test-world'
import { refundsWorld } from './refunds/refunds.test-world'

// Gateway accounts (Finance slice 11 plan §5, §9; decision 0061): the company's Paystack balance
// is a collection account of its own kind. It is never offered or accepted where a person records
// a receipt or pays money out, never printed on a letter, never edited or archived, and the
// database refuses one of the wrong shape or a write that slips past a service.

const T = { timeout: 120_000 }

// Refund payments post through the ledger seam; the books aren't started here.
const ledger = vi.hoisted(() => ({ ledgerPost: vi.fn(async () => {}) }))
vi.mock('./ledger-seam', async (original) => ({
  ...(await original<typeof import('./ledger-seam')>()),
  ...ledger,
}))

const gatewayOf = (tx: DbOrTx, w: ReceiptsWorld) =>
  createGatewayAccount(tx, {
    organizationId: w.org.id,
    entityId: w.victoria.id,
    companyName: 'Victoria Gardens Dev. Ltd',
    createdByUserId: w.org.owner.id,
  })

/** The write in a savepoint; the check or guard that refused it, or null. */
async function refusedBy(tx: DbOrTx, write: (sp: DbOrTx) => Promise<unknown>) {
  let constraint: string | null = null
  await tx
    .transaction(async (sp) => {
      await write(sp)
      throw new Error('undo')
    })
    .catch((e: { cause?: { constraint?: string }; constraint?: string; message?: string }) => {
      if (e.message === 'undo') return
      constraint = e.cause?.constraint ?? e.constraint ?? e.message ?? 'error'
    })
  return constraint
}

const insertAccount = (sp: DbOrTx, w: ReceiptsWorld, values: string) =>
  sp.execute(sql`insert into collection_accounts (organization_id, entity_id, kind, bank_code,
    bank_name, account_name, account_number, currency, show_on_letters, created_by_user_id)
    values (${w.org.id}, ${w.victoria.id}, ${sql.raw(values)}, ${w.org.owner.id})`)

describe('a gateway account in the database', () => {
  it('is NGN, never on letters, with no number or bank code; a bank always has a number', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      for (const bad of [
        `'gateway', null, 'Paystack', 'Paystack · VG', null, 'USD', false`,
        `'gateway', null, 'Paystack', 'Paystack · VG', null, 'NGN', true`,
        `'gateway', null, 'Paystack', 'Paystack · VG', '0123456780', 'NGN', false`,
        `'gateway', '035', 'Paystack', 'Paystack · VG', null, 'NGN', false`,
        `'bank', '035', 'Wema Bank', 'VG', null, 'NGN', true`,
      ]) {
        expect(await refusedBy(tx, (sp) => insertAccount(sp, w, bad)), bad).toBe(
          'collection_accounts_kind_shape',
        )
      }
      expect(await gatewayOf(tx, w)).toBeTruthy()
    }),
  )

  it('keeps its kind, names, currency and letters flag, and is never archived', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const gw = await gatewayOf(tx, w)
      for (const change of [
        sql`kind = 'bank', account_number = '0123456780'`,
        sql`bank_name = 'Paystack Ltd'`,
        sql`account_name = 'Someone else'`,
        sql`archived_at = now(), archived_by_user_id = ${w.org.owner.id}`,
      ]) {
        const e = await tx
          .transaction((sp) =>
            sp.execute(sql`update collection_accounts set ${change} where id = ${gw}`),
          )
          .catch((err) => err)
        expect(isGuardViolation(e, 'collection_accounts_fixed')).toBe(true)
      }
      // A bank account keeps its kind too.
      const e = await tx
        .transaction((sp) =>
          sp.execute(sql`update collection_accounts set kind = 'gateway', account_number = null,
            bank_code = null, show_on_letters = false where id = ${w.wema}`),
        )
        .catch((err) => err)
      expect(isGuardViolation(e, 'collection_accounts_fixed')).toBe(true)
    }),
  )
})

describe('Bank accounts with a gateway', () => {
  it('lists it with its kind and no number, and filters banks only when asked', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const gw = await gatewayOf(tx, w)
      const list = w.client(w.tunde.user).client.finance.collectionAccounts.list
      const all = await list({ entityId: w.victoria.id, currency: 'NGN' })
      expect(all.items.find((a) => a.id === gw)).toMatchObject({
        kind: 'gateway',
        accountNumber: null,
        bankName: 'Paystack',
        accountName: 'Paystack · Victoria Gardens Dev. Ltd',
        showOnLetters: false,
      })
      const banks = await list({ entityId: w.victoria.id, currency: 'NGN', kind: 'bank' })
      expect(banks.items.map((a) => a.id)).toEqual([w.wema])
    }),
  )

  it('refuses to edit, archive or restore it, in words', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const gw = await gatewayOf(tx, w)
      const accounts = w.client(w.tunde.user).client.finance.collectionAccounts
      const refused = { code: 'CONFLICT', data: { reason: 'gateway_account' } }
      await expect(
        accounts.update({
          id: gw,
          expectedVersion: 1,
          entityId: w.victoria.id,
          bankCode: '035',
          bankName: 'Wema Bank',
          accountName: 'Mine now',
          accountNumber: '0123456780',
          currency: 'NGN',
          showOnLetters: true,
        }),
      ).rejects.toMatchObject({ ...refused, message: GATEWAY_ACCOUNT_MESSAGE })
      await expect(accounts.archive({ id: gw })).rejects.toMatchObject(refused)
      await expect(accounts.restore({ id: gw })).rejects.toMatchObject(refused)
    }),
  )
})

describe('Record receipt with a gateway', () => {
  it('never offers it in Into account, and refuses it with the existing words', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const gw = await gatewayOf(tx, w)
      const sub = await w.offer('A-02', w.adaeze.id)
      const client = w.client(w.tunde.user).client
      const draft = await client.finance.receipts.draft({ subscriptionId: sub })
      expect(draft.accounts.map((a) => a.id)).toEqual([w.wema])
      await expect(w.record(w.tunde.user, sub, DEPOSIT, { account: gw })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'account_not_company' },
        message: expect.stringMatching(/^Pick one of Victoria Gardens Dev\. Ltd's NGN accounts/),
      })
    }),
  )

  it('is refused by the receipts guard on a write that skips the service', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const gw = await gatewayOf(tx, w)
      const sub = await w.offer('A-02', w.adaeze.id)
      await w.record(w.tunde.user, sub, '1000.00', { email: false })
      // A copy of a real receipt, into the gateway: refused before any other check.
      const got = await refusedBy(tx, async (sp) => {
        await sp.execute(sql`create temp table receipt_copy on commit drop as
          select * from receipts where organization_id = ${w.org.id} and subscription_id = ${sub}`)
        await sp.execute(sql`update receipt_copy set id = uuidv7(), number = number + 100,
          collection_account_id = ${gw}, pdf_file_id = null, emailed_at = null`)
        await sp.execute(sql`insert into receipts select * from receipt_copy`)
      })
      expect(got).toBe('receipts_into_gateway')
    }),
  )
})

describe('letters with a gateway', () => {
  it('print only the company’s bank accounts', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      await gatewayOf(tx, w)
      const out = await paymentInstructions(
        tx,
        { organizationId: w.org.id },
        {
          entityId: w.victoria.id,
          currency: 'NGN',
          number: 'SUB-0001',
        },
      )
      expect(out.accounts).toEqual([
        { bankName: 'Wema Bank', accountName: 'Collections', accountNumber: '0123456789' },
      ])
    }),
  )
})

describe('a refund payment with a gateway', () => {
  it('is refused by the service and by the guard', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const gw = await gatewayOf(tx, w)
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      await expect(w.pay(w.tunde.user, refundId, '1000.00', { account: gw })).rejects.toMatchObject(
        { code: 'CONFLICT', data: { reason: 'account_unavailable' } },
      )
      const insert = (account: string) => (sp: DbOrTx) =>
        sp.execute(sql`insert into refund_payments (organization_id, entity_id, refund_id,
          subscription_id, paid_on, amount, currency, amount_ngn, collection_account_id,
          recorded_by_user_id)
          values (${w.org.id}, ${w.victoria.id}, ${refundId}, ${sub}, ${TODAY}, 1000, 'NGN',
            1000, ${account}, ${w.tunde.user.id})`)
      expect(await refusedBy(tx, insert(gw))).toBe('refund_payments_fit')
      // The same write from the bank account passes: only the gateway was refused.
      expect(await refusedBy(tx, insert(w.wema))).toBeNull()
    }),
  )
})
