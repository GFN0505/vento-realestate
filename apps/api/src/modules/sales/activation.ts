import { idExpired, type KycStatus, type SubscriptionMoney } from '@vento/shared'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { buyerKyc, subscriptions, units } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import { type SeamCtx, subscriptionMoney } from '@/modules/payments/seam'
import { sourceOfFundsNeeded } from './kyc-read'
import { type SubscriptionRecord, subscriptionTarget } from './subscription-access'

// offered → active the moment both facts hold, whichever lands last (slice 3 plan §2, decision
// 0042): the deposit is paid AND the buyer's KYC is satisfied. Both paths that change a fact
// (a receipt through onMoneyChanged, KYC verify) lock the subscription before reading the other
// side's fact, so under READ COMMITTED the second sees the first's commit: exactly once. Never
// moves back.

export type KycFact = {
  status: KycStatus
  idExpiresOn: string | null
  sourceOfFunds: string | null
}

/** Why KYC isn't satisfied for this price, or null when it is. */
export async function kycNeed(
  db: DbOrTx,
  kyc: KycFact | null,
  contractPriceNgn: string,
  today: string,
): Promise<'not_verified' | 'id_expired' | 'source_of_funds' | null> {
  if (kyc?.status !== 'verified') return 'not_verified'
  if (idExpired(kyc.idExpiresOn, today)) return 'id_expired'
  if (!kyc.sourceOfFunds && (await sourceOfFundsNeeded(db, today, contractPriceNgn))) {
    return 'source_of_funds'
  }
  return null
}

/** KYC satisfied (question 7): verified, ID not expired on Lagos today, source of funds if due. */
export async function kycSatisfied(
  db: DbOrTx,
  kyc: KycFact | null,
  contractPriceNgn: string,
  today: string,
): Promise<boolean> {
  return (await kycNeed(db, kyc, contractPriceNgn, today)) === null
}

export async function kycFactOf(
  db: DbOrTx,
  organizationId: string,
  contactId: string,
): Promise<KycFact | null> {
  const [k] = await db
    .select({
      status: buyerKyc.status,
      idExpiresOn: buyerKyc.idExpiresOn,
      sourceOfFunds: buyerKyc.sourceOfFunds,
    })
    .from(buyerKyc)
    .where(and(eq(buyerKyc.organizationId, organizationId), eq(buyerKyc.contactId, contactId)))
  return k ?? null
}

type Target = { subscriptionIds: readonly string[] } | { contactId: string }

/** Open subscriptions of the target, locked in id order (the lock order's subscription step). */
async function lockOpen(tx: DbOrTx, organizationId: string, target: Target) {
  const which =
    'contactId' in target
      ? eq(subscriptions.contactId, target.contactId)
      : target.subscriptionIds.length
        ? inArray(subscriptions.id, [...target.subscriptionIds])
        : sql`false`
  return tx
    .select()
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.organizationId, organizationId),
        which,
        inArray(subscriptions.status, ['offered', 'active']),
      ),
    )
    .orderBy(asc(subscriptions.id))
    .for('update')
}

async function activate(tx: DbOrTx, ctx: SeamCtx, s: SubscriptionRecord, money: SubscriptionMoney) {
  await tx
    .update(subscriptions)
    .set({
      status: 'active',
      activatedAt: sql`now()`,
      version: sql`${subscriptions.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(subscriptions.organizationId, ctx.organizationId), eq(subscriptions.id, s.id)))
  // The unit is "Sold": locked after the subscription (receipt paths never hold a unit first).
  await tx
    .update(units)
    .set({ status: 'subscribed', updatedAt: sql`now()` })
    .where(
      and(
        eq(units.organizationId, ctx.organizationId),
        eq(units.id, s.unitId),
        eq(units.status, 'reserved'),
      ),
    )
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.subscription.activated',
    actor: ctx.actor,
    target: subscriptionTarget(s),
    metadata: {
      projectId: s.projectId,
      entityId: s.entityId,
      unitId: s.unitId,
      depositReceived: money.depositReceived,
      currency: money.currency,
    },
  })
}

async function complete(tx: DbOrTx, ctx: SeamCtx, s: SubscriptionRecord) {
  await tx
    .update(subscriptions)
    .set({
      status: 'completed',
      completedAt: sql`now()`,
      version: sql`${subscriptions.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(subscriptions.organizationId, ctx.organizationId), eq(subscriptions.id, s.id)))
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.subscription.completed',
    actor: ctx.actor,
    target: subscriptionTarget(s),
    metadata: { projectId: s.projectId, entityId: s.entityId, unitId: s.unitId },
  })
}

/**
 * Moves each of the target's subscriptions as far as its facts allow: offered → active (deposit
 * paid and KYC satisfied), active → completed (fully paid). Returns the ids that moved.
 */
export async function activateReady(
  tx: DbOrTx,
  ctx: SeamCtx,
  target: Target,
  today: string,
): Promise<{ activated: string[]; completed: string[] }> {
  const out = { activated: [] as string[], completed: [] as string[] }
  const locked = await lockOpen(tx, ctx.organizationId, target)
  if (locked.length === 0) return out
  const money = await subscriptionMoney(tx, ctx.organizationId, locked, today)
  const kycByContact = new Map<string, KycFact | null>()
  for (const s of locked) {
    const m = money.get(s.id)
    if (!m) continue
    let status = s.status
    if (status === 'offered' && m.depositPaid) {
      if (!kycByContact.has(s.contactId)) {
        kycByContact.set(s.contactId, await kycFactOf(tx, ctx.organizationId, s.contactId))
      }
      const kyc = kycByContact.get(s.contactId) ?? null
      if (await kycSatisfied(tx, kyc, s.contractPriceNgn, today)) {
        await activate(tx, ctx, s, m)
        out.activated.push(s.id)
        status = 'active'
      }
    }
    if (status === 'active' && m.fullyPaid) {
      await complete(tx, ctx, s)
      out.completed.push(s.id)
    }
  }
  return out
}
