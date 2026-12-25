import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { organizations } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'
import { readOnly } from './read-only'

// Tools run read-only (spec "How it works" 3): a write inside fails, the result of a read comes
// back, and the surrounding transaction is read-write again afterwards.

describe('readOnly', () => {
  it('returns a read and refuses a write, then leaves the outer transaction writable', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const name = await readOnly(tx, async (ro) => {
        const [row] = await ro
          .select({ name: organizations.name })
          .from(organizations)
          .where(eq(organizations.id, org.id))
        return row?.name
      })
      expect(name).toBeTruthy()
      await expect(
        readOnly(tx, (ro) =>
          ro.update(organizations).set({ name: 'Changed' }).where(eq(organizations.id, org.id)),
        ),
      ).rejects.toThrow()
      const [row] = await tx
        .update(organizations)
        .set({ name: 'Renamed outside' })
        .where(eq(organizations.id, org.id))
        .returning({ name: organizations.name })
      expect(row?.name).toBe('Renamed outside')
      const ro = await tx.execute<{ t: string }>(
        sql`select current_setting('transaction_read_only') as t`,
      )
      expect(ro.rows[0]?.t).toBe('off')
    }))
})
