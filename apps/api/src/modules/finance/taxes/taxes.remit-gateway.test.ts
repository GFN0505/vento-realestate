import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import { createGatewayAccount } from '@/test/factories'
import { DEC, NRS_REF, REMIT_ON, remitAs, remitIn, taxesWorld } from './taxes.test-world'

// Finance slice 11 (plan §5, §9; slice 10 §9's promise): WHT is never remitted from a gateway
// account. The service refuses it with the existing words, and `wht_remittances_from_bank`
// refuses a write that skips the service.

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

describe('remitting WHT from a gateway account', () => {
  it('is refused by the service and by the guard', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const gw = await createGatewayAccount(tx, {
        organizationId: w.org.id,
        entityId: w.victoria.id,
        companyName: 'Victoria Gardens Dev. Ltd',
        createdByUserId: w.org.owner.id,
      })
      await expect(remitAs(tx, w, remitIn(w, { collectionAccountId: gw }))).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'account_unavailable' },
      })
      const insert = (account: string, key: string) => (sp: DbOrTx) =>
        sp.execute(sql`insert into wht_remittances (organization_id, entity_id, authority,
          period_month, paid_on, collection_account_id, amount, payment_count, reference,
          request_key, recorded_by_user_id)
          values (${w.org.id}, ${w.victoria.id}, 'nrs', ${`${DEC}-01`}, ${REMIT_ON}, ${account},
            892000, 2, ${NRS_REF}, ${key}, ${w.tunde.user.id})`)
      expect(await refusedBy(tx, insert(gw, '0190b000-0000-7000-8000-00000000ab01'))).toBe(
        'wht_remittances_from_bank',
      )
      const fromBank = await refusedBy(tx, insert(w.wema, '0190b000-0000-7000-8000-00000000ab02'))
      expect(fromBank).not.toBe('wht_remittances_from_bank')
    }),
  )
})
