import { and, asc, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { auditEvents, ledgerAccounts } from '@/db/schema'
import type { TestUser } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { cr, dr, ledgerWorld, writeEntry } from './ledger.test-world'

// The chart tests' world: ledgerWorld (Victoria Gardens started with Wema ··6789, Parkview set up
// with Access ··4321) seen through the router, with helpers to find accounts and their events.

export async function chartWorld(tx: DbOrTx) {
  const w = await ledgerWorld(tx)
  const client = (user: TestUser = w.org.owner) => clientAs(tx, user).client
  /** The account as the owner's chart shows it (id, version, companies…). */
  const row = async (code: string) => {
    const id = await w.accountId(code)
    const page = await client().accounting.chart.list({ show: 'all', q: code })
    const found = page.items.find((a) => a.id === id)
    if (!found) throw new Error(`${code} not on the chart`)
    return found
  }
  /** ₦amount on `debitCode` in Victoria Gardens, against `creditCode`. */
  const balance = async (debitCode: string, creditCode: string, amount: string) =>
    writeEntry(tx, w.org, {
      entityId: w.victoria.id,
      lines: [dr(await w.accountId(debitCode), amount), cr(await w.accountId(creditCode), amount)],
    })
  /** Oldest first (ids are v7: in a test transaction every `created_at` is the same). */
  const events = (accountId: string) =>
    tx
      .select({
        action: auditEvents.action,
        before: auditEvents.before,
        after: auditEvents.after,
        label: auditEvents.targetLabel,
        metadata: auditEvents.metadata,
      })
      .from(auditEvents)
      .where(and(eq(auditEvents.organizationId, w.org.id), eq(auditEvents.targetId, accountId)))
      .orderBy(asc(auditEvents.id))
  const stored = async (id: string) => {
    const [a] = await tx
      .select({ name: ledgerAccounts.name, archivedAt: ledgerAccounts.archivedAt })
      .from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.organizationId, w.org.id), eq(ledgerAccounts.id, id)))
    return a
  }
  /** On (true), off (false) or no row (null) for the account in the company. */
  const activation = async (accountId: string, entityId: string) => {
    const { rows } = await tx.execute<{ on: boolean }>(sql`
      select switched_off_at is null as on from ledger_account_companies
      where organization_id = ${w.org.id} and account_id = ${accountId} and entity_id = ${entityId}`)
    return rows[0]?.on ?? null
  }
  return { ...w, client, row, balance, events, stored, activation }
}
export type ChartWorld = Awaited<ReturnType<typeof chartWorld>>
