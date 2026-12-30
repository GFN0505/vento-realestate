import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import { createGatewayAccount } from '@/test/factories'
import { PAID_ON, payAs, payInput, payWorld } from './bills.pay.test-world'
import { accountsOf } from './pay-read'

// Finance slice 11 (plan §5, §9; 0111's promise): a bill is never paid from a gateway account
// (the company's Paystack balance). The pay sheet (and the remittance sheet, which reads the
// same list) never offers one, the service refuses it with the existing words, and
// `bill_payments_payable` refuses a write that skips the service.

const T = { timeout: 120_000 }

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

describe('paying a bill with a gateway account', () => {
  it('is never offered, refused by the service and by the guard', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const gw = await createGatewayAccount(tx, {
        organizationId: w.org.id,
        entityId: w.victoria.id,
        companyName: 'Victoria Gardens Dev. Ltd',
        createdByUserId: w.org.owner.id,
      })
      const offered = await accountsOf(tx, w.org.id, w.victoria.id, PAID_ON)
      expect(offered.map((a) => a.id)).not.toContain(gw)
      expect(offered.map((a) => a.id)).toContain(w.wema)
      await expect(
        payAs(tx, w, await payInput(w, w.billId, '100.00', { collectionAccountId: gw })),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'account_unavailable' } })
      const insert = (account: string, key: string) => (sp: DbOrTx) =>
        sp.execute(sql`insert into bill_payments (organization_id, entity_id, bill_id, vendor_id,
          paid_on, collection_account_id, settled, wht_amount, bank_amount, settles_rest,
          payee_kind, payee_resident, payee_has_tax_id, payee_tax_id_last4,
          payee_small_declared, payer_small_company, month_before, request_key,
          recorded_by_user_id)
          values (${w.org.id}, ${w.victoria.id}, ${w.billId}, ${w.bua.id}, ${PAID_ON}, ${account},
            100, 0, 100, false, 'company', true, true, '0001', false, false, 0, ${key},
            ${w.tunde.user.id})`)
      expect(await refusedBy(tx, insert(gw, '0190a000-0000-7000-8000-00000000ab01'))).toBe(
        'bill_payments_payable',
      )
      // The same write from the bank account passes the guard (the commit checks come later).
      expect(await refusedBy(tx, insert(w.wema, '0190a000-0000-7000-8000-00000000ab02'))).toBeNull()
    }),
  )
})
