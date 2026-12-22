import type { DbOrTx } from './client'

/**
 * Runs `read` in one `repeatable read`, read-only transaction, so every query sees the same
 * snapshot: a document built from several reads (a statement of account) can't mix a receipt
 * committed between two of them. Inside an open transaction (a caller's, a test's) Postgres can't
 * change the isolation, so it becomes a savepoint of that one and reads its snapshot.
 */
export function consistentRead<T>(db: DbOrTx, read: (tx: DbOrTx) => Promise<T>): Promise<T> {
  return db.transaction(read, { isolationLevel: 'repeatable read', accessMode: 'read only' })
}
