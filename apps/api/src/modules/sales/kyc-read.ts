import type { ORPCError } from '@orpc/server'
import {
  auditDateText,
  hasPermission,
  idExpired,
  KYC_DOCUMENT_KIND_LABELS,
  KYC_ID_TYPE_LABELS,
  KYC_REVIEWS_SHOWN,
  type KycDetail,
  type KycFacts,
  kycMissing,
  lagosTodayIso,
  maskIdNumber,
  sourceOfFundsRequired,
} from '@vento/shared'
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import {
  auditEvents,
  buyerKyc,
  buyerKycDocuments,
  buyerKycReviews,
  files,
  users,
} from '@/db/schema'
import { conflict, forbidden, notFound } from '@/lib/errors'
import { ACTOR_STANDING, actorFor } from '@/modules/audit/audit-read.service'
import { findRuleOn } from '@/platform/statutory'
import { type BuyerRecord, loadBuyer } from './buyer-access'
import {
  buyerCompaniesOf,
  highestOpenPriceNgn,
  otherVerifierExists,
  salesAgentsOf,
} from './kyc-verifiers'

// A buyer's KYC as the KYC card shows it (Sales slice 2 plan §4), and the checks Verify runs, in
// one place so the card's refusal and the server's answer never differ. The ID number is never
// read here: only its last four, as the mask (decision 0041).

type ReadCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'user'>

export type KycRow = typeof buyerKyc.$inferSelect

/**
 * The buyer's KYC record, locked for a change when asked (`lock`), or held FOR SHARE while a
 * decision rests on it (`share`: allocation reads it so a flag lands before or after, never
 * between the check and the write); NOT_FOUND without one.
 */
export async function loadKyc(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  contactId: string,
  options: { lock?: boolean; share?: boolean } = {},
): Promise<KycRow> {
  const query = db
    .select()
    .from(buyerKyc)
    .where(and(eq(buyerKyc.organizationId, ctx.organizationId), eq(buyerKyc.contactId, contactId)))
  const [row] = options.lock
    ? await query.for('update')
    : options.share
      ? await query.for('share')
      : await query
  if (!row) throw notFound()
  return row
}

/** The current (not replaced) document of each kind. */
export async function currentDocuments(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  contactId: string,
) {
  return db
    .select({
      kind: buyerKycDocuments.kind,
      fileId: buyerKycDocuments.fileId,
      name: files.originalName,
      contentType: files.contentType,
      sizeBytes: files.sizeBytes,
      addedAt: buyerKycDocuments.createdAt,
    })
    .from(buyerKycDocuments)
    .innerJoin(
      files,
      and(
        eq(files.organizationId, buyerKycDocuments.organizationId),
        eq(files.id, buyerKycDocuments.fileId),
      ),
    )
    .where(
      and(
        eq(buyerKycDocuments.organizationId, ctx.organizationId),
        eq(buyerKycDocuments.contactId, contactId),
        isNull(buyerKycDocuments.replacedAt),
      ),
    )
}

export function kycFacts(
  b: Pick<BuyerRecord, 'kind' | 'address' | 'rcNumber'>,
  k: KycRow,
  docs: { hasIdScan: boolean; hasCacCertificate: boolean },
): KycFacts {
  return {
    kind: b.kind,
    directorName: k.directorName,
    idType: k.idType,
    idIssuingCountry: k.idIssuingCountry,
    hasIdNumber: k.idNumberHash !== null,
    idExpiresOn: k.idExpiresOn,
    hasIdScan: docs.hasIdScan,
    hasCacCertificate: docs.hasCacCertificate,
    address: b.address,
    occupation: k.occupation,
    pep: k.pep,
    rcNumber: b.rcNumber,
  }
}

/**
 * Whether source of funds is needed (question 7): always until compliance verifies the threshold;
 * then for a contract price at or above it (the buyer's highest open one; none, never).
 */
export async function sourceOfFundsNeeded(
  db: DbOrTx,
  today: string,
  contractPriceNgn: string | null = null,
): Promise<boolean> {
  const rule = await findRuleOn(db, 'aml.source_of_funds_threshold', today)
  return sourceOfFundsRequired(rule, contractPriceNgn)
}

/** "Chidi" for a person, the company's name for a company (KYC and allocation copy). */
export const callName = (b: Pick<BuyerRecord, 'name' | 'kind'>): string =>
  b.kind === 'individual' ? (b.name.split(' ')[0] ?? b.name) : b.name

export type VerifyCheck =
  | { ok: true; noOtherVerifier: boolean }
  | { ok: false; error: ORPCError<string, unknown> }

/**
 * Whether the caller may verify now (plan §2): complete, ID not expired on the Lagos date, source
 * of funds when needed, and not the sale's agent or whoever saved the details, unless nobody else
 * could. The order is the card's: what to fix first.
 */
export async function verifyCheck(
  db: DbOrTx,
  ctx: ReadCtx,
  b: BuyerRecord,
  k: KycRow,
  facts: KycFacts,
  today: string,
): Promise<VerifyCheck> {
  if (k.status === 'verified') {
    return {
      ok: false,
      error: conflict('already_verified', `${b.name}'s KYC is verified already.`),
    }
  }
  const missing = kycMissing(facts)
  if (k.status === 'not_collected' || missing.length > 0) {
    return {
      ok: false,
      error: conflict(
        'kyc_incomplete',
        missing.length > 0
          ? `Add the missing details first: ${missing.join(', ')}.`
          : 'Save the KYC details before verifying them.',
        { missing },
      ),
    }
  }
  if (idExpired(k.idExpiresOn, today) && k.idType && k.idExpiresOn) {
    const what = KYC_ID_TYPE_LABELS[k.idType].toLowerCase()
    return {
      ok: false,
      error: conflict(
        'id_expired',
        `${callName(b)}'s ${what} expired on ${auditDateText(k.idExpiresOn)}. Add the new one.`,
      ),
    }
  }
  if (
    !k.sourceOfFunds &&
    (await sourceOfFundsNeeded(db, today, await highestOpenPriceNgn(db, ctx, b.id)))
  ) {
    return {
      ok: false,
      error: conflict('source_of_funds_needed', 'Add where the money comes from before verifying.'),
    }
  }
  const agents = await salesAgentsOf(db, ctx, b.id)
  const isAgent = agents.includes(ctx.user.id)
  // Everyone who saved since the last review (security M1); the latest saver at least.
  const makers = [...new Set([...k.makerUserIds, ...(k.savedByUserId ? [k.savedByUserId] : [])])]
  const isMaker = makers.includes(ctx.user.id)
  if (!isAgent && !isMaker) return { ok: true, noOtherVerifier: false }
  const someoneElse = await otherVerifierExists(db, ctx, {
    excludeUserIds: [...agents, ...makers, ctx.user.id],
    entityIds: await buyerCompaniesOf(db, ctx, b.id),
  })
  if (!someoneElse) return { ok: true, noOtherVerifier: true }
  return {
    ok: false,
    error: isAgent
      ? forbidden('verifier_is_agent', 'You sold this unit, so someone else verifies the buyer.')
      : forbidden('verifier_is_maker', 'You entered these details, so someone else verifies them.'),
  }
}

/** The person behind a KYC action, by name ("Someone" when the account is gone). */
const decider = alias(users, 'kyc_decider')

/** The buyer's KYC card (sales.view + compliance.view). */
export async function kycDetail(db: DbOrTx, ctx: ReadCtx, contactId: string): Promise<KycDetail> {
  const b = await loadBuyer(db, ctx, contactId)
  const today = lagosTodayIso()
  const [k, docs, reviews, sofNeeded] = await runQueries(db, [
    () => loadKyc(db, ctx, contactId),
    () => currentDocuments(db, ctx, contactId),
    () =>
      db
        .select({
          outcome: buyerKycReviews.outcome,
          note: buyerKycReviews.note,
          noOtherVerifier: buyerKycReviews.noOtherVerifier,
          at: buyerKycReviews.createdAt,
          by: decider.name,
        })
        .from(buyerKycReviews)
        .innerJoin(decider, eq(decider.id, buyerKycReviews.decidedByUserId))
        .where(
          and(
            eq(buyerKycReviews.organizationId, ctx.organizationId),
            eq(buyerKycReviews.contactId, contactId),
          ),
        )
        .orderBy(desc(buyerKycReviews.createdAt), desc(buyerKycReviews.id))
        .limit(KYC_REVIEWS_SHOWN),
    async () => sourceOfFundsNeeded(db, today, await highestOpenPriceNgn(db, ctx, contactId)),
  ])
  const [saver] = k.savedByUserId
    ? await db.select({ name: users.name }).from(users).where(eq(users.id, k.savedByUserId))
    : []
  const file = (kind: 'id_scan' | 'cac_certificate') => {
    const d = docs.find((x) => x.kind === kind)
    return d
      ? {
          fileId: d.fileId,
          // The kind, never the uploaded file's name: a name can carry the ID number (review 7).
          name: KYC_DOCUMENT_KIND_LABELS[kind],
          contentType: d.contentType ?? 'application/octet-stream',
          sizeBytes: d.sizeBytes,
          addedAt: d.addedAt.toISOString(),
        }
      : null
  }
  const facts = kycFacts(b, k, {
    hasIdScan: docs.some((d) => d.kind === 'id_scan'),
    hasCacCertificate: docs.some((d) => d.kind === 'cac_certificate'),
  })
  const canEdit = hasPermission(ctx.member.permissions, 'compliance', 'edit')
  const live = b.archivedAt === null
  const decidable = k.status === 'pending' || k.status === 'flagged'
  const check = canEdit && live && decidable ? await verifyCheck(db, ctx, b, k, facts, today) : null
  const asReview = (r: (typeof reviews)[number]) => ({
    outcome: r.outcome,
    by: { name: r.by },
    at: r.at.toISOString(),
    note: r.note,
    noOtherVerifier: r.noOtherVerifier,
  })
  const latest = reviews[0]
  return {
    contactId: b.id,
    status: k.status,
    directorName: k.directorName,
    idType: k.idType,
    idIssuingCountry: k.idIssuingCountry,
    idMasked: k.idNumberLast4 ? maskIdNumber(k.idNumberLast4) : null,
    idExpiresOn: k.idExpiresOn,
    idExpired: k.status !== 'not_collected' && idExpired(k.idExpiresOn, today),
    idScan: file('id_scan'),
    cacCertificate: file('cac_certificate'),
    address: b.address,
    occupation: k.occupation,
    sourceOfFunds: k.sourceOfFunds,
    sourceOfFundsNote: k.sourceOfFundsNote,
    pep: k.pep,
    pepNote: k.pepNote,
    savedAt: k.savedAt?.toISOString() ?? null,
    savedBy: k.savedAt ? { name: saver?.name ?? 'Someone' } : null,
    decision:
      (k.status === 'verified' || k.status === 'flagged') && latest ? asReview(latest) : null,
    reviews: reviews.map(asReview),
    sourceOfFundsRequired: sofNeeded,
    missing: kycMissing(facts),
    version: k.version,
    can: {
      save: canEdit && live,
      verify: check?.ok === true,
      flag: canEdit && live && (k.status === 'pending' || k.status === 'verified'),
      openFiles: canEdit,
    },
    refusals: check && !check.ok ? { verify: check.error.message } : {},
  }
}

/** The KYC events that bump its version: who to name when a sheet goes stale. */
const KYC_VERSION_EVENTS = ['sales.kyc.saved', 'sales.kyc.verified', 'sales.kyc.flagged'] as const

export async function kycChangedBy(
  db: DbOrTx,
  organizationId: string,
  contactId: string,
): Promise<string> {
  const [row] = await db
    .select({
      actorUserId: auditEvents.actorUserId,
      actorName: auditEvents.actorName,
      actorStanding: ACTOR_STANDING,
    })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, organizationId),
        eq(auditEvents.targetType, 'buyer'),
        eq(auditEvents.targetId, contactId),
        inArray(auditEvents.action, [...KYC_VERSION_EVENTS]),
      ),
    )
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(1)
  return row ? actorFor(row).name : 'Someone'
}
