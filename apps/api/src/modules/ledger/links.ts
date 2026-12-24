import type { LedgerEvent, LedgerSource, PostingOutcome } from '@vento/shared'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { journalLines, postingLinks } from '@/db/schema'
import type { StoredLine } from './lines'

// What became of a posting key (plan §2, "Covered or not"), and an entry's lines to mirror.

export type Link = { event: LedgerEvent; outcome: PostingOutcome; entryId: string | null }

/** The link for the record under any of `events` (a reversal is `reversed` or `reversed_covered`). */
export async function readLink(
  tx: DbOrTx,
  organizationId: string,
  source: LedgerSource,
  sourceId: string,
  events: readonly LedgerEvent[],
): Promise<Link | null> {
  const [link] = await tx
    .select({
      event: postingLinks.event,
      outcome: postingLinks.outcome,
      entryId: postingLinks.entryId,
    })
    .from(postingLinks)
    .where(
      and(
        eq(postingLinks.organizationId, organizationId),
        eq(postingLinks.sourceType, source),
        eq(postingLinks.sourceId, sourceId),
        inArray(postingLinks.event, [...events]),
      ),
    )
    .limit(1)
  return link ?? null
}

/** Each record's link under `event` (a batch of keys of one source). */
export async function readLinks(
  tx: DbOrTx,
  organizationId: string,
  source: LedgerSource,
  sourceIds: readonly string[],
  event: LedgerEvent,
): Promise<Map<string, Link>> {
  if (sourceIds.length === 0) return new Map()
  const rows = await tx
    .select({
      sourceId: postingLinks.sourceId,
      event: postingLinks.event,
      outcome: postingLinks.outcome,
      entryId: postingLinks.entryId,
    })
    .from(postingLinks)
    .where(
      and(
        eq(postingLinks.organizationId, organizationId),
        eq(postingLinks.sourceType, source),
        eq(postingLinks.event, event),
        inArray(postingLinks.sourceId, [...sourceIds]),
      ),
    )
  return new Map(rows.map(({ sourceId, ...link }) => [sourceId, link]))
}

const storedLine = {
  accountId: journalLines.accountId,
  debit: journalLines.debit,
  credit: journalLines.credit,
  currency: journalLines.currency,
  currencyAmount: journalLines.currencyAmount,
  fxRate: journalLines.fxRate,
  fxRateSource: journalLines.fxRateSource,
  fxRateDate: journalLines.fxRateDate,
  projectId: journalLines.projectId,
  phaseId: journalLines.phaseId,
  subscriptionId: journalLines.subscriptionId,
  contactId: journalLines.contactId,
  counterpartyEntityId: journalLines.counterpartyEntityId,
  collectionAccountId: journalLines.collectionAccountId,
  memo: journalLines.memo,
}

/** Several posted entries' lines, each in position order. */
export async function entriesLines(
  tx: DbOrTx,
  organizationId: string,
  entryIds: readonly string[],
): Promise<Map<string, StoredLine[]>> {
  const out = new Map<string, StoredLine[]>()
  if (entryIds.length === 0) return out
  const rows = await tx
    .select({ entryId: journalLines.entryId, ...storedLine })
    .from(journalLines)
    .where(
      and(
        eq(journalLines.organizationId, organizationId),
        inArray(journalLines.entryId, [...entryIds]),
      ),
    )
    .orderBy(asc(journalLines.entryId), asc(journalLines.position))
  for (const { entryId, ...line } of rows) {
    const list = out.get(entryId) ?? []
    list.push(line)
    out.set(entryId, list)
  }
  return out
}

/** A posted entry's lines in position order. */
export function entryLines(
  tx: DbOrTx,
  organizationId: string,
  entryId: string,
): Promise<StoredLine[]> {
  return tx
    .select(storedLine)
    .from(journalLines)
    .where(and(eq(journalLines.organizationId, organizationId), eq(journalLines.entryId, entryId)))
    .orderBy(asc(journalLines.position))
}

const ids = (values: readonly string[]) =>
  sql.join(
    values.map((v) => sql`${v}::uuid`),
    sql`, `,
  )

/**
 * Whether any journal line names one of these sales or buyers, other than the entries of the
 * given opening positions (decision 0066) and, with any given, the opening balances' entries:
 * a sale an import added has no money but its opening (Undo refuses anything else first), so a
 * line of the opening entry naming it is that opening's paid to date, counted in buyer money held
 * and taken back out by its `undone_covered` entry (slice 3 owner Q2). A register import's Undo asks this after locking its
 * sales and contacts FOR UPDATE: the line guard takes KEY SHARE on both, so no new line can name
 * them until Undo commits, and nothing it deletes can be left in the ledger.
 */
export async function postedNaming(
  tx: DbOrTx,
  organizationId: string,
  named: { subscriptionIds: readonly string[]; contactIds: readonly string[] },
  exceptOpenings: readonly string[],
): Promise<boolean> {
  const { subscriptionIds: subs, contactIds: contacts } = named
  if (subs.length === 0 && contacts.length === 0) return false
  const result = await tx.execute(sql`
    select 1 from journal_lines l
    join journal_entries e on e.organization_id = l.organization_id and e.id = l.entry_id
    where l.organization_id = ${organizationId}
      and (${subs.length ? sql`l.subscription_id in (${ids(subs)})` : sql`false`}
        or ${contacts.length ? sql`l.contact_id in (${ids(contacts)})` : sql`false`})
      ${
        exceptOpenings.length
          ? sql`and not (e.source_type = 'opening_position' and e.source_id in (${ids(exceptOpenings)}))
              and e.source_type <> 'opening_balance'`
          : sql``
      }
    limit 1
  `)
  return result.rows.length > 0
}
