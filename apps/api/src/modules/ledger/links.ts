import type { LedgerEvent, LedgerSource, PostingOutcome } from '@vento/shared'
import { and, asc, eq, inArray } from 'drizzle-orm'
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

/** A posted entry's lines in position order. */
export function entryLines(
  tx: DbOrTx,
  organizationId: string,
  entryId: string,
): Promise<StoredLine[]> {
  return tx
    .select({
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
    })
    .from(journalLines)
    .where(and(eq(journalLines.organizationId, organizationId), eq(journalLines.entryId, entryId)))
    .orderBy(asc(journalLines.position))
}
