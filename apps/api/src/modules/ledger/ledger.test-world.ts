import { randomUUID } from 'node:crypto'
import { Decimal, type LedgerEvent, type LedgerSource } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { collectionAccounts, journalEntries, journalLines, ledgerAccounts } from '@/db/schema'
import { nextEntityNumber } from '@/lib/counters'
import { approvedJournalRequest } from '@/test/approved-request'
import {
  createEntity,
  createOrganization,
  createProject,
  createVendor,
  startBooks,
  type TestOrg,
} from '@/test/factories'

// The ledger tests' world (Finance slice 2 plan §9): Victoria Gardens Dev. Ltd with its books
// started on 30 Nov 2026 and Wema ··6789; Parkview Homes Ltd set up but not started, with Access
// ··4321; a project in Victoria Gardens and BUA as a vendor. Entries are written straight to the
// tables, as PR 2's `post` will, so each guard can be hit on its own.

export const START = '2026-11-30'
export const DAY = '2026-12-15'

export async function bankAccount(
  tx: DbOrTx,
  org: TestOrg,
  entityId: string,
  o: { bankName?: string; number?: string; currency?: string } = {},
) {
  const currency = o.currency ?? 'NGN'
  const [row] = await tx
    .insert(collectionAccounts)
    .values({
      organizationId: org.id,
      entityId,
      bankCode: currency === 'NGN' ? '035' : null,
      bankName: o.bankName ?? 'Wema Bank',
      accountName: 'Collections',
      accountNumber: o.number ?? '0123456789',
      currency,
      createdByUserId: org.owner.id,
    })
    .returning({ id: collectionAccounts.id })
  if (!row) throw new Error('no bank account')
  return row.id
}

export async function ledgerWorld(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
  const parkview = await createEntity(tx, org, { name: 'Parkview Homes Ltd' })
  const wema = await bankAccount(tx, org, victoria.id)
  const access = await bankAccount(tx, org, parkview.id, {
    bankName: 'Access Bank',
    number: '0987654321',
  })
  const project = await createProject(tx, org, { entityId: victoria.id })
  const vendor = await createVendor(tx, org, { name: 'BUA Distributors Ltd' })
  await startBooks(tx, org, victoria.id, { startOn: START })
  const accountId = async (code: string) => {
    const [a] = await tx
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.organizationId, org.id), eq(ledgerAccounts.code, code)))
    if (!a) throw new Error(`no account ${code}`)
    return a.id
  }
  return { org, victoria, parkview, wema, access, project, vendor, accountId }
}
export type LedgerWorld = Awaited<ReturnType<typeof ledgerWorld>>

export type TestLine = Partial<typeof journalLines.$inferInsert> & { accountId: string }

/** An NGN debit or credit line; spread overrides over it. */
export const dr = (accountId: string, amount: string, more: Partial<TestLine> = {}): TestLine => ({
  accountId,
  debit: amount,
  credit: '0',
  currency: 'NGN',
  currencyAmount: amount,
  ...more,
})
export const cr = (accountId: string, amount: string, more: Partial<TestLine> = {}): TestLine => ({
  accountId,
  debit: '0',
  credit: amount,
  currency: 'NGN',
  currencyAmount: new Decimal(amount).negated().toFixed(2),
  ...more,
})

/** Runs the deferred commit checks now, then defers them again for the rest of the test. */
export async function settle(tx: DbOrTx) {
  await tx.execute(sql`set constraints all immediate`)
  await tx.execute(sql`set constraints all deferred`)
}

export type TestEntry = {
  entityId: string
  lines: TestLine[]
  entryDate?: string
  sourceType?: LedgerSource
  sourceId?: string
  event?: LedgerEvent
  reverses?: string
  lineCount?: number
}

/** Writes an entry and its lines, numbered in its company, then runs the commit checks. */
export async function writeEntry(tx: DbOrTx, org: TestOrg, e: TestEntry) {
  const entryDate = e.entryDate ?? DAY
  const [entry] = await tx
    .insert(journalEntries)
    .values({
      organizationId: org.id,
      entityId: e.entityId,
      number: await nextEntityNumber(tx, org.id, e.entityId, 'journal_entry'),
      entryDate,
      sourceType: e.sourceType ?? 'manual_journal',
      sourceId: e.sourceId ?? randomUUID(),
      event: e.event ?? (e.reverses ? 'reversed' : 'posted'),
      description: 'Test entry',
      reversesEntryId: e.reverses ?? null,
      approvalRequestId:
        (e.sourceType ?? 'manual_journal') === 'manual_journal'
          ? await approvedJournalRequest(tx, org.id)
          : null,
      postedByUserId: org.owner.id,
      lineCount: e.lineCount ?? e.lines.length,
    })
    .returning()
  if (!entry) throw new Error('no entry')
  if (e.lines.length > 0) {
    await tx.insert(journalLines).values(
      e.lines.map((l, i) => ({
        organizationId: org.id,
        entityId: e.entityId,
        entryId: entry.id,
        entryDate,
        position: i + 1,
        currency: 'NGN',
        currencyAmount: '0',
        ...l,
      })),
    )
  }
  await settle(tx)
  return entry
}

/** Runs `write` in a savepoint and returns what it threw (undefined if it passed). */
export async function refused(tx: DbOrTx, write: (inner: DbOrTx) => Promise<unknown>) {
  return tx
    .transaction(async (inner) => {
      await write(inner)
      await settle(inner)
    })
    .then(
      () => undefined,
      (e: unknown) => e,
    )
}

/** A line row for an entry already written (to try adding one later, or in another company). */
export function lineRow(
  org: TestOrg,
  entry: { id: string; entityId: string; entryDate: string },
  line: TestLine,
  position: number,
  entityId = entry.entityId,
): typeof journalLines.$inferInsert {
  return {
    currency: 'NGN',
    currencyAmount: '0',
    ...line,
    organizationId: org.id,
    entityId,
    entryId: entry.id,
    entryDate: entry.entryDate,
    position,
  }
}
