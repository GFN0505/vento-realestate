import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { rulesWorld, sentAndApproved } from './bills.approve.test-world'

// 0108's posting guards against a bill approved through the real service (Finance slice 8 plan
// §11 "guards", the posting part; bills.guards-flow.test.ts walks the rest by hand): a void after
// approval commits only with the mirror of its entry; the cleared values hold to what the takes
// took; the entry itself is append-only.

const T = { timeout: 120_000 }

/** Runs `write` in a savepoint with the named deferred check made immediate; returns its error. */
async function attempt(tx: DbOrTx, write: (sp: DbOrTx) => Promise<unknown>, check: string) {
  let error: unknown = null
  await tx
    .transaction(async (sp) => {
      await write(sp)
      await sp.execute(sql`set constraints ${sql.raw(check)} immediate`)
      throw new Error('undo')
    })
    .catch((e: unknown) => {
      if ((e as Error).message !== 'undo') error = e
    })
  await tx.execute(sql`set constraints ${sql.raw(check)} deferred`)
  return error
}

describe('an approved bill at the table', () => {
  it('commits a void after approval only with its mirror entry', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id } = await sentAndApproved(w, tx)
      const e = await attempt(
        tx,
        (sp) =>
          sp.execute(sql`update vendor_bills set status = 'void', voided_at = now(),
            voided_by_user_id = ${w.org.owner.id}, void_reason = 'Raw void', version = version + 1
            where id = ${id}`),
        'vendor_bills_posted',
      )
      expect(isGuardViolation(e, 'vendor_bills_posted'), String(e)).toBe(true)
    }),
  )

  it('never lets a cleared value change after the approving transaction', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id } = await sentAndApproved(w, tx)
      const e = await attempt(
        tx,
        (sp) =>
          sp.execute(sql`update vendor_bill_receipt_lines set cleared_ngn = cleared_ngn - 1
            where bill_id = ${id}`),
        'all',
      )
      expect(e).not.toBeNull()
    }),
  )

  it('keeps the posted entry append-only', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id } = await sentAndApproved(w, tx)
      const e = await attempt(
        tx,
        (sp) =>
          sp.execute(sql`update journal_lines set memo = 'edited' where entry_id in (
            select id from journal_entries where source_type = 'vendor_bill' and source_id = ${id})`),
        'all',
      )
      expect(e).not.toBeNull()
    }),
  )
})
