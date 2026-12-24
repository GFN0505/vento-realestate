import { and, eq, isNull, sql } from 'drizzle-orm'
import { ensureLedgerReady } from '@/modules/ledger/chart-setup'
import type { DbOrTx } from './client'
import { booksSettings, ledgerAccounts } from './schema'

// The golden thread's chart of accounts (Finance spec, "Seed data"; plan §8): Vento Homes Ltd's
// chart copied from template v1 as Olumide's first Accounting open would, on in all four live
// companies, each bank account with its own ledger account. No company's books start here: slice
// 3 seeds the start dates and opening balances. Run after the receipts seed (bank accounts).
// Idempotent: a second run finds the ledger ready and changes nothing.

export type LedgerSeedInput = {
  organizationId: string
  owner: { id: string; name: string }
}

export type LedgerSeedResult = { accounts: number; bankAccounts: number; companies: number }

export async function seedLedger(db: DbOrTx, input: LedgerSeedInput): Promise<LedgerSeedResult> {
  const { organizationId, owner } = input
  await db.transaction((tx) =>
    ensureLedgerReady(tx, { organizationId, userId: owner.id, name: owner.name }),
  )
  const [row] = await db
    .select({
      accounts: sql<number>`count(*)::int`,
      bankAccounts: sql<number>`count(${ledgerAccounts.collectionAccountId})::int`,
    })
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.organizationId, organizationId))
  const [books] = await db
    .select({ companies: sql<number>`count(*)::int` })
    .from(booksSettings)
    .where(and(eq(booksSettings.organizationId, organizationId), isNull(booksSettings.startedAt)))
  return {
    accounts: row?.accounts ?? 0,
    bankAccounts: row?.bankAccounts ?? 0,
    companies: books?.companies ?? 0,
  }
}
