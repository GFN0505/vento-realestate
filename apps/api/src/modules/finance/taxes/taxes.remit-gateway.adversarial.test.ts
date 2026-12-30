import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { createEntity, createGatewayAccount, createOrganization } from '@/test/factories'
import { bankAccount } from '../../ledger/ledger.test-world'
import { DEC, NRS_REF, REMIT_ON, remitAs, remitIn, taxesWorld } from './taxes.test-world'

// Finance slice 11 (plan §9): WHT is never remitted from another organization's account, and a
// stored remittance can't be repointed at a gateway.

const T = { timeout: 120_000 }

describe('remitting from an account that isn’t yours', () => {
  it('is refused by the service and the guard, bank and gateway alike', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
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
          remitAs(tx, w, remitIn(w, { collectionAccountId: account })),
        ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'account_unavailable' } })
        n += 1
        const e = await tx
          .transaction((sp) =>
            sp.execute(sql`insert into wht_remittances (organization_id, entity_id, authority,
              period_month, paid_on, collection_account_id, amount, payment_count, reference,
              request_key, recorded_by_user_id)
              values (${w.org.id}, ${w.victoria.id}, 'nrs', ${`${DEC}-01`}, ${REMIT_ON},
                ${account}, 892000, 2, ${NRS_REF},
                ${`0190b000-0000-7000-8000-00000000cd0${n}`}, ${w.tunde.user.id})`),
          )
          .catch((err) => err)
        expect(isGuardViolation(e, 'wht_remittances_from_bank')).toBe(true)
      }
    }),
  )

  it('a stored remittance cannot be moved to a gateway', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const gw = await createGatewayAccount(tx, {
        organizationId: w.org.id,
        entityId: w.victoria.id,
        companyName: 'Victoria Gardens Dev. Ltd',
        createdByUserId: w.org.owner.id,
      })
      await remitAs(tx, w, remitIn(w))
      const e = await tx
        .transaction((sp) =>
          sp.execute(sql`update wht_remittances set collection_account_id = ${gw}
            where organization_id = ${w.org.id}`),
        )
        .catch((err) => err)
      expect(isGuardViolation(e, 'wht_remittances_append_only')).toBe(true)
    }),
  )
})
