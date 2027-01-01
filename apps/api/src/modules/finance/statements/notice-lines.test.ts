import { subscriptionRef } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { subscriptions } from '@/db/schema'
import { DEPOSIT } from '@/modules/payments/receipts.test-world'
import { noticeOn } from '@/modules/payments/transfer-notices/notices.test-world'
import { withRollback } from '@/test/db'
import { createMember, createOrganization, setOverride } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { statementsWorld } from './statements.test-world'

// Three ways to get paid B4: a notice's suggested statement lines. Only open credits proposing
// the notice's sale for its amount; another organization, another company and a member limited
// to projects get NOT_FOUND; the payment page's flag off is NOT_FOUND too; a member without
// Finance view is FORBIDDEN.

const T = { timeout: 120_000 }
const AMOUNT = '2479167.00'

async function world(tx: Parameters<typeof statementsWorld>[0]) {
  const w = await statementsWorld(tx)
  await w.record(w.tunde.user, w.sale, DEPOSIT)
  const notice = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
  const [s] = await tx
    .select({ number: subscriptions.number })
    .from(subscriptions)
    .where(eq(subscriptions.id, w.sale))
  return { ...w, notice, ref: subscriptionRef(s?.number ?? 0) }
}

describe('statements.noticeLines', T, () => {
  it('suggests the open credit that proposes the sale for the same amount, and no other', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const statement = await w.importLines(
        [
          { narration: `TRF ADAEZE ${w.ref} INST 1`, credit: AMOUNT },
          { narration: `TRF ADAEZE ${w.ref} PART`, credit: '1000.00' },
          { narration: 'TRF FRM SOMEONE ELSE', credit: AMOUNT },
        ],
        { closing: '0.00' },
      )
      const out = await w.statements().noticeLines({ noticeId: w.notice })
      expect(out.items).toHaveLength(1)
      expect(out.items[0]).toMatchObject({ statementId: statement, amount: AMOUNT })
      const line = out.items[0]
      if (!line) throw new Error('a line')
      await w.confirm(statement, [line.id])
      expect((await w.statements().noticeLines({ noticeId: w.notice })).items).toHaveLength(0)
    }))

  it('keeps other organizations, other companies and project-limited members out', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const other = await createOrganization(tx)
      const stranger = await createMember(tx, other, { role: 'finance', name: 'Other Finance' })
      const theirs = clientAs(tx, stranger.user, { activeOrganizationId: other.id }).client
      await expect(theirs.statements.noticeLines({ noticeId: w.notice })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(
        w.statements(w.funmi.user).noticeLines({ noticeId: w.notice }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const onSite = await createMember(tx, w.org, {
        role: 'finance',
        name: 'Site Finance',
        projectIds: [w.vg.id],
      })
      await expect(
        w.statements(onSite.user).noticeLines({ noticeId: w.notice }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('is unavailable without the payment page', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.payment_page', enabled: false })
      await expect(w.statements().noticeLines({ noticeId: w.notice })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('leaves out a line in another currency and a line proposed for another sale', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const other = await w.offer('A-03', w.adaeze.id)
      const naira = await w.importLines(
        [{ narration: `TRF ADAEZE ${w.ref} OTHER UNIT`, credit: AMOUNT }],
        { closing: '0.00' },
      )
      const dollars = await w.importLines(
        [{ narration: `TRF ADAEZE ${w.ref} USD`, credit: AMOUNT }],
        { account: w.vgUsd, closing: '0.00' },
      )
      // Each as if the rules had proposed it: one for the other sale, one for this sale in dollars.
      await tx.execute(sql`
        update bank_statement_lines set proposed_subscription_id = ${other}
        where organization_id = ${w.org.id} and statement_id = ${naira}`)
      await tx.execute(sql`
        update bank_statement_lines set proposed_subscription_id = ${w.sale}
        where organization_id = ${w.org.id} and statement_id = ${dollars}`)
      expect((await w.statements().noticeLines({ noticeId: w.notice })).items).toHaveLength(0)
    }))

  it('is refused to a member without Finance view', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await expect(
        w.statements(w.grace.user).noticeLines({ noticeId: w.notice }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }))
})
