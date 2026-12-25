import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// Ask's tools run in a read-only transaction (spec "How it works" 3): Postgres refuses any write
// inside it, so a page service that writes on read (as Approvals' expiry does) fails loudly
// instead of changing data. The transaction is always rolled back, never committed. Inside a
// test's transaction it is a savepoint: `set local` ends with it, so the outer transaction is
// read-write again afterwards (tested).

class ReadOnlyDone extends Error {}

export async function readOnly<T>(db: DbOrTx, fn: (tx: DbOrTx) => Promise<T>): Promise<T> {
  let result: { value: T } | null = null
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local transaction_read_only = on`)
      result = { value: await fn(tx) }
      throw new ReadOnlyDone()
    })
  } catch (error) {
    if (!(error instanceof ReadOnlyDone)) throw error
  }
  // Set just before the sentinel is thrown, so it is present whenever we get here.
  if (!result) throw new Error('read-only transaction ended without a result')
  return (result as { value: T }).value
}
