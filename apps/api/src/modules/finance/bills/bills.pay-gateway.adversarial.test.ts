import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { createEntity, createGatewayAccount, createOrganization } from '@/test/factories'
import { bankAccount } from '../../ledger/ledger.test-world'
import { payAs, payInput, payWorld } from './bills.pay.test-world'

// Finance slice 11 (plan §9): another organization's bank or gateway never pays a bill, and a
// stored payment can't be repointed at a gateway.

const T = { timeout: 120_000 }

describe('paying a bill from an account that isn’t yours', () => {
  it('is refused by the service and the guard, bank and gateway alike', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const other = await createOrganization(tx)
      const company = await createEntity(tx, other, { name: 'Harbour Close Homes Ltd' })
      const bank = await bankAccount(tx, other, company.id, { number: '5555555555' })
      const gw = await createGatewayAccount(tx, {
        organizationId: other.id,
        entityId: company.id,
        companyName: 'Harbour Close Homes Ltd',
        createdByUserId: other.owner.id,
      })
      let n = 0
      for (const account of [bank, gw]) {
        await expect(
          payAs(tx, w, await payInput(w, w.billId, '100.00', { collectionAccountId: account })),
        ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'account_unavailable' } })
        n += 1
        const e = await tx
          .transaction((sp) =>
            sp.execute(sql`insert into bill_payments (organization_id, entity_id, bill_id,
              vendor_id, paid_on, collection_account_id, settled, wht_amount, bank_amount,
              settles_rest, payee_kind, payee_resident, payee_has_tax_id, payee_tax_id_last4,
              payee_small_declared, payer_small_company, month_before, request_key,
              recorded_by_user_id)
              values (${w.org.id}, ${w.victoria.id}, ${w.billId}, ${w.bua.id}, '2026-12-20',
                ${account}, 100, 0, 100, false, 'company', true, true, '0001', false, false, 0,
                ${`0190a000-0000-7000-8000-00000000cd0${n}`}, ${w.tunde.user.id})`),
          )
          .catch((err) => err)
        expect(isGuardViolation(e, 'bill_payments_payable')).toBe(true)
      }
    }),
  )

  it('a stored payment cannot be moved to a gateway', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const gw = await createGatewayAccount(tx, {
        organizationId: w.org.id,
        entityId: w.victoria.id,
        companyName: 'Victoria Gardens Dev. Ltd',
        createdByUserId: w.org.owner.id,
      })
      await payAs(tx, w, await payInput(w, w.billId, '100.00'))
      const e = await tx
        .transaction((sp) =>
          sp.execute(sql`update bill_payments set collection_account_id = ${gw}
            where organization_id = ${w.org.id}`),
        )
        .catch((err) => err)
      expect(isGuardViolation(e, 'bill_payments_append_only')).toBe(true)
    }),
  )
})
