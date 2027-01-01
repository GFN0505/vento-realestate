import {
  DISCOUNT_REASON_LABELS,
  LETTER_SNAPSHOT_VERSION,
  type LetterOfOfferSnapshot,
  letterOfOfferSnapshot,
  letterRef,
  PRICE_CHARGE_DUE_LABELS,
  type ScheduleRow,
  subscriptionRef,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { salesDocuments, subscriptionCharges } from '@/db/schema'
import { type AuditActor, recordAudit } from '@/modules/audit/audit.service'
import { paymentInstructions } from '@/modules/payments/seam'
import { letterFacts } from './letter-facts'
import { LETTER_KINDS, type LetterKind, type LetterSnapshots } from './letter-kinds'
import type { SubscriptionRecord } from './subscription-access'

// The letter of offer's snapshot (slice 3 plan §2, decision 0037): everything the PDF prints,
// taken in the create or extend transaction, so later branding, terms or price changes never
// change an issued letter. The buyer appears by name and address only (letter-facts.ts).
// `issueLetter` stores any letter kind's version.

type Ctx = { organizationId: string; actor: AuditActor }

/** The schedule rows as the letter prints them (in the plan's currency, ≈ ₦ beside a foreign one). */
function scheduleLines(rows: readonly ScheduleRow[]) {
  return rows.map((r) => ({
    label: r.label,
    dueOn: r.dueOn,
    amount: r.amount,
    amountNgn: r.currency === 'NGN' ? null : r.amountNgn,
  }))
}

/**
 * The snapshot of letter `version` of this subscription: read now, inside the caller's
 * transaction, then frozen. `rows` are the schedule's live rows (after an extension, the moved
 * deposit date).
 */
export async function letterSnapshot(
  tx: DbOrTx,
  ctx: Ctx,
  sub: SubscriptionRecord,
  letter: { number: number; version: number; issuedOn: string; issuedByName: string },
  schedule: { rows: readonly ScheduleRow[]; total: string; totalNgn: string | null },
): Promise<LetterOfOfferSnapshot> {
  const facts = await letterFacts(tx, ctx.organizationId, sub)
  const charges = await tx
    .select()
    .from(subscriptionCharges)
    .where(
      and(
        eq(subscriptionCharges.organizationId, ctx.organizationId),
        eq(subscriptionCharges.subscriptionId, sub.id),
      ),
    )
    .orderBy(subscriptionCharges.position)
  const deposit = schedule.rows.find((r) => r.kind === 'deposit')
  if (!deposit) throw new Error('letterSnapshot: the schedule has no deposit')
  const number = subscriptionRef(sub.number)
  const snapshot: LetterOfOfferSnapshot = {
    version: LETTER_SNAPSHOT_VERSION,
    number: letterRef(letter.number),
    letterVersion: letter.version,
    subscriptionNumber: number,
    issuedOn: letter.issuedOn,
    issuedByName: letter.issuedByName,
    ...facts,
    price: {
      currency: sub.currency as LetterOfOfferSnapshot['price']['currency'],
      listPrice: sub.listPrice,
      discountAmount: sub.discountAmount,
      discountReason: sub.discountReason ? DISCOUNT_REASON_LABELS[sub.discountReason] : null,
      planName: sub.planName,
      planChangePercent: sub.planPriceChangePercent,
      planChangeAmount: sub.planPriceChangeAmount,
      contractPriceNgn: sub.contractPriceNgn,
      contractPrice: sub.contractPrice,
      fx:
        sub.fxRate && sub.fxRateSource && sub.fxRateDate
          ? { rate: sub.fxRate, source: sub.fxRateSource, date: sub.fxRateDate }
          : null,
      charges: charges.map((c) => ({
        name: c.name,
        amount: c.amount,
        amountNgn: c.amountNgn,
        due: PRICE_CHARGE_DUE_LABELS[c.due],
      })),
    },
    deposit: { amount: deposit.amount, dueOn: deposit.dueOn },
    plan: { months: sub.months, firstInstalmentOn: sub.firstInstalmentOn },
    schedule: {
      rows: scheduleLines(schedule.rows),
      total: schedule.total,
      totalNgn: sub.currency === 'NGN' ? null : schedule.totalNgn,
    },
    // The bank accounts lead and the buyer's own account follows once it exists (decisions 0088
    // and 0091): never on a brand-new buyer's first letter, frozen in the sale's own transaction
    // (plan §13 Q3). The amount to send is read from the schedule as on the day it's issued.
    paymentInstructions: await paymentInstructions(
      tx,
      ctx,
      {
        id: sub.id,
        entityId: sub.entityId,
        currency: sub.currency,
        number: sub.number,
        contactId: sub.contactId,
      },
      { day: letter.issuedOn },
    ),
  }
  // The renderer refuses a snapshot that doesn't read; refuse it here first.
  return letterOfOfferSnapshot.parse(snapshot)
}

/**
 * Issues version `version` of a letter of `kind` (1 first, then the next, superseding the last
 * issued one of that kind): the row, its snapshot and the audit event. The PDF is rendered after
 * commit.
 */
export async function issueLetter<K extends LetterKind>(
  tx: DbOrTx,
  ctx: Ctx & { userId: string },
  sub: SubscriptionRecord,
  kind: K,
  snapshot: LetterSnapshots[K],
  letter: { number: number; version: number },
  /** A reissue's "Why?" (`metadata.reason`). */
  extra: { reason?: string } = {},
): Promise<{ id: string }> {
  // The renderer refuses a snapshot that doesn't read; never store one.
  if (!LETTER_KINDS[kind].read(snapshot)) {
    throw new Error('issueLetter: snapshot does not match its kind')
  }
  const ref = LETTER_KINDS[kind].ref(letter.number)
  if (letter.version > 1) {
    await tx
      .update(salesDocuments)
      .set({ status: 'superseded', updatedAt: sql`now()` })
      .where(
        and(
          eq(salesDocuments.organizationId, ctx.organizationId),
          eq(salesDocuments.subscriptionId, sub.id),
          eq(salesDocuments.kind, kind),
          eq(salesDocuments.status, 'issued'),
        ),
      )
  }
  const [row] = await tx
    .insert(salesDocuments)
    .values({
      organizationId: ctx.organizationId,
      subscriptionId: sub.id,
      kind,
      number: letter.number,
      version: letter.version,
      snapshot,
      issuedByUserId: ctx.userId,
    })
    .returning({ id: salesDocuments.id })
  if (!row) throw new Error('letter insert failed')
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.document.issued',
    actor: ctx.actor,
    target: { type: 'sales_document', id: row.id, label: ref },
    metadata: {
      projectId: sub.projectId,
      entityId: sub.entityId,
      subscriptionId: sub.id,
      kind,
      number: ref,
      version: letter.version,
      ...(extra.reason && { reason: extra.reason }),
    },
  })
  return row
}
