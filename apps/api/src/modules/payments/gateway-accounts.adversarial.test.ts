import { eq, sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { collectionAccounts } from '@/db/schema'
import { isGuardViolation } from '@/lib/errors'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import {
  createEntity,
  createGatewayAccount,
  createMember,
  createOrganization,
} from '@/test/factories'
import { bankAccount } from '../ledger/ledger.test-world'
import { DEPOSIT, type ReceiptsWorld } from './receipts.test-world'
import { refundsWorld } from './refunds/refunds.test-world'

// Gateway accounts under attack (Finance slice 11 plan §9; decision 0061): another
// organization's accounts never listed, changed or paid from, by service or by SQL; a member
// without the permission or the company gets nothing; and no UPDATE or DELETE reaches around the
// insert guards.

const T = { timeout: 120_000 }

const ledger = vi.hoisted(() => ({ ledgerPost: vi.fn(async () => {}) }))
vi.mock('./ledger-seam', async (original) => ({
  ...(await original<typeof import('./ledger-seam')>()),
  ...ledger,
}))

const gatewayIn = (tx: DbOrTx, w: ReceiptsWorld, entityId = w.victoria.id) =>
  createGatewayAccount(tx, {
    organizationId: w.org.id,
    entityId,
    companyName: 'Victoria Gardens Dev. Ltd',
    createdByUserId: w.org.owner.id,
  })

/** Another organization with a company, a bank account and a gateway. */
async function stranger(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const company = await createEntity(tx, org, { name: 'Harbour Close Homes Ltd' })
  const bank = await bankAccount(tx, org, company.id, { number: '5555555555' })
  const gw = await createGatewayAccount(tx, {
    organizationId: org.id,
    entityId: company.id,
    companyName: 'Harbour Close Homes Ltd',
    createdByUserId: org.owner.id,
  })
  return { org, company, bank, gw }
}

const editOf = (w: ReceiptsWorld, id: string, entityId = w.victoria.id) => ({
  id,
  expectedVersion: 1,
  entityId,
  bankCode: '035',
  bankName: 'Wema Bank',
  accountName: 'Mine now',
  accountNumber: '0123450000',
  currency: 'NGN' as const,
  showOnLetters: true,
})

const row = async (tx: DbOrTx, id: string) =>
  (await tx.select().from(collectionAccounts).where(eq(collectionAccounts.id, id)))[0]

describe('another organization’s accounts', () => {
  it('are never listed, edited, archived or restored: NOT_FOUND, unchanged', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const s = await stranger(tx)
      const accounts = w.client(w.tunde.user).client.finance.collectionAccounts
      const ids = (await accounts.list({})).items.map((a) => a.id)
      expect(ids).not.toContain(s.gw)
      expect(ids).not.toContain(s.bank)
      expect((await accounts.list({ entityId: s.company.id })).items).toEqual([])
      const before = await row(tx, s.gw)
      // NOT_FOUND, never "Paystack keeps this account", which would say it exists.
      for (const id of [s.gw, s.bank]) {
        await expect(accounts.update(editOf(w, id))).rejects.toMatchObject({ code: 'NOT_FOUND' })
        await expect(accounts.archive({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
        await expect(accounts.restore({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(await row(tx, s.gw)).toEqual(before)
    }),
  )

  it('take no receipt and pay no refund, by service or by SQL', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const s = await stranger(tx)
      const offered = await w.offer('A-02', w.adaeze.id)
      for (const account of [s.gw, s.bank]) {
        await expect(w.record(w.tunde.user, offered, DEPOSIT, { account })).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
      }
      const sub = await w.paidSale('A-03')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      for (const account of [s.gw, s.bank]) {
        await expect(w.pay(w.tunde.user, refundId, '1000.00', { account })).rejects.toMatchObject({
          code: expect.stringMatching(/^(NOT_FOUND|CONFLICT)$/),
        })
        const e = await tx
          .transaction((sp) =>
            sp.execute(sql`insert into refund_payments (organization_id, entity_id, refund_id,
              subscription_id, paid_on, amount, currency, amount_ngn, collection_account_id,
              recorded_by_user_id)
              values (${w.org.id}, ${w.victoria.id}, ${refundId}, ${sub}, ${TODAY}, 1000, 'NGN',
                1000, ${account}, ${w.tunde.user.id})`),
          )
          .catch((err) => err)
        expect(isGuardViolation(e, 'refund_payments_fit')).toBe(true)
      }
    }),
  )
})

describe('a gateway and a member who may not', () => {
  it('a sales member cannot edit or archive it', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const gw = await gatewayIn(tx, w)
      const accounts = w.client(w.grace.user).client.finance.collectionAccounts
      await expect(accounts.update(editOf(w, gw))).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(accounts.archive({ id: gw })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }),
  )

  it('a member limited to another company never sees it', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const gw = await gatewayIn(tx, w)
      const limited = await createMember(tx, w.org, {
        role: 'finance',
        name: 'Parkview only',
        entityIds: [w.parkview.id],
      })
      const accounts = w.client(limited.user).client.finance.collectionAccounts
      expect((await accounts.list({})).items.map((a) => a.id)).toEqual([w.access])
      await expect(accounts.update(editOf(w, gw))).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(accounts.archive({ id: gw })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }),
  )

  it('another company’s receipt and refund cannot name it either', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const parkviewGw = await gatewayIn(tx, w, w.parkview.id)
      const sub = await w.offer('A-02', w.adaeze.id)
      await expect(
        w.record(w.tunde.user, sub, DEPOSIT, { account: parkviewGw }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'account_not_company' } })
    }),
  )
})

describe('reaching around the insert guards', () => {
  it('no update moves a receipt or a refund payment into the gateway', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const gw = await gatewayIn(tx, w)
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      await w.pay(w.tunde.user, refundId, '1000.00')
      for (const [table, guard] of [
        ['receipts', 'receipts_flow'],
        ['refund_payments', 'refund_payments_fit'],
      ] as const) {
        const e = await tx
          .transaction((sp) =>
            sp.execute(sql`update ${sql.identifier(table)} set collection_account_id = ${gw}
              where organization_id = ${w.org.id}`),
          )
          .catch((err) => err)
        expect(isGuardViolation(e, guard)).toBe(true)
      }
    }),
  )

  it('the gateway cannot be given a number, moved, printed, re-currencied or deleted', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const s = await stranger(tx)
      const gw = await gatewayIn(tx, w)
      const before = await row(tx, gw)
      for (const statement of [
        sql`update collection_accounts set account_number = '0123456780' where id = ${gw}`,
        sql`update collection_accounts set bank_code = '035' where id = ${gw}`,
        sql`update collection_accounts set currency = 'USD' where id = ${gw}`,
        sql`update collection_accounts set show_on_letters = true where id = ${gw}`,
        sql`update collection_accounts set entity_id = ${w.parkview.id} where id = ${gw}`,
        sql`update collection_accounts set organization_id = ${s.org.id},
          entity_id = ${s.company.id} where id = ${gw}`,
        sql`delete from collection_accounts where id = ${gw}`,
      ]) {
        await expect(tx.transaction((sp) => sp.execute(statement))).rejects.toThrow()
      }
      expect(await row(tx, gw)).toEqual(before)
    }),
  )

  it('a temporary table of the same name does not fool the guards’ bank test', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const gw = await gatewayIn(tx, w)
      await tx.execute(sql`create temp table collection_accounts
        (organization_id uuid, id uuid, kind text) on commit drop`)
      await tx.execute(sql`insert into pg_temp.collection_accounts
        values (${w.org.id}, ${gw}, 'bank')`)
      const got = await tx.execute<{ bank: boolean }>(
        sql`select public.collection_account_is_bank(${w.org.id}, ${gw}) as bank`,
      )
      expect(got.rows[0]?.bank).toBe(false)
    }),
  )
})
