import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { ledgerAccounts } from '@/db/schema'
import { isGuardViolation } from '@/lib/errors'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { withRollback } from '@/test/db'
import { startBooks } from '@/test/factories'
import { cr, dr, refused, START, writeEntry } from './ledger.test-world'

// Decision 0066: a line's subscription has no foreign key, so `journal_lines_valid` keeps it to a
// real sale of the line's own company. Through a real sale (Adaeze's A-02 in Victoria Gardens).

describe('0090 a line names only its own company’s sale', () => {
  it('accepts the sale in its company and refuses it in another', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sale = await w.offer('A-02', w.adaeze.id)
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      await startBooks(tx, w.org, w.parkview.id, { startOn: START })
      const code = async (c: string) => {
        const [a] = await tx
          .select({ id: ledgerAccounts.id })
          .from(ledgerAccounts)
          .where(and(eq(ledgerAccounts.organizationId, w.org.id), eq(ledgerAccounts.code, c)))
        return a?.id ?? ''
      }
      const [held, other] = [await code('2200'), await code('6900')]
      const lines = [dr(other, '25500000.00'), cr(held, '25500000.00', { subscriptionId: sale })]
      const write = (entityId: string) =>
        refused(tx, (t) => writeEntry(t, w.org, { entityId, lines }))
      expect(await write(w.victoria.id)).toBeUndefined()
      expect(isGuardViolation(await write(w.parkview.id), 'journal_lines_valid')).toBe(true)
    }))
})
