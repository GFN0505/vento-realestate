import {
  buildSchedule,
  type CreateSubscriptionParsed,
  contractPrice,
  createSubscriptionInput,
  discountAmount,
  foreignAmount,
  lagosTodayIso,
  scheduleInput,
} from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { loadMembership, type ServiceContext } from '@/access/context'
import { createMemoryTransport } from '@/email/transports/memory'
import { env } from '@/env'
import { assertLocalOnly } from '@/lib/local-only'
import { reserve } from '@/modules/sales/reservations.service'
import { salesRules } from '@/modules/sales/sales-settings.service'
import { createSubscription } from '@/modules/sales/subscription-create'
import { subscriptionDraft } from '@/modules/sales/subscription-draft'
import { availabilityForOrganization } from '@/platform/snapshot'
import type { Storage } from '@/storage'
import type { DbOrTx } from './client'
import {
  contacts,
  projectLetterTerms,
  projects,
  reservations,
  subscriptions,
  units,
} from './schema'
import {
  LETTER_TERMS_SEED,
  RESERVATION_SEED,
  SALE_SEEDS,
  type SaleSeed,
} from './seed-subscriptions-data'

// The golden thread's sales (Sales slice 3 plan §10), through the real services and the same
// figures the New subscription flow sends: Grace offers A-14 to Adaeze and B-02 to Chidi (fixed
// in GBP), asks Olumide for Bola's 7% on Lekki Pearl C-11, and holds C-05 for Ifeoma. Letters
// are stored but never emailed. Run after seed-buyers.ts, the starter plans and the branding.
// Idempotent: a unit with an open sale or hold is left alone.

export type Person = { id: string; name: string; email: string }

export type SubscriptionsSeedInput = {
  organizationId: string
  grace: Person
  storage: Storage
  /** Lagos today; the tests pin it. */
  today?: string
  now?: Date
}

export type SubscriptionsSeedResult = { offered: number; pending: number; reserved: number }

/** A service context for one seed person (the receipts seed uses it too). */
export async function seedContextOf(
  db: DbOrTx,
  input: { organizationId: string; grace: Person; storage: Storage },
): Promise<ServiceContext> {
  const membership = await loadMembership(db, input.grace.id, input.organizationId)
  if (membership?.organizationId !== input.organizationId) {
    throw new Error(`${input.grace.name} is not a member of the seed organization`)
  }
  return {
    db,
    organizationId: input.organizationId,
    organizationName: membership.organizationName,
    user: input.grace,
    member: membership.member,
    sessionId: null,
    features: await availabilityForOrganization(db, input.organizationId),
    storage: input.storage,
  }
}

export async function unitAndBuyer(
  ctx: ServiceContext,
  project: string,
  unit: string,
  buyer: string,
) {
  const [u] = await ctx.db
    .select({ id: units.id })
    .from(units)
    .innerJoin(
      projects,
      and(eq(projects.organizationId, units.organizationId), eq(projects.id, units.projectId)),
    )
    .where(
      and(
        eq(units.organizationId, ctx.organizationId),
        eq(projects.name, project),
        eq(units.number, unit),
      ),
    )
  const [b] = await ctx.db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.organizationId, ctx.organizationId), eq(contacts.name, buyer)))
  if (!u || !b) throw new Error(`Seed sale missing: ${project} ${unit} for ${buyer}`)
  return { unitId: u.id, contactId: b.id }
}

/** Whether the unit already has an open sale or hold (a re-run). */
export async function taken(ctx: ServiceContext, unitId: string): Promise<boolean> {
  const [sale] = await ctx.db
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.organizationId, ctx.organizationId),
        eq(subscriptions.unitId, unitId),
        inArray(subscriptions.status, ['offered', 'active', 'completed']),
      ),
    )
  const [hold] = await ctx.db
    .select({ id: reservations.id })
    .from(reservations)
    .where(
      and(
        eq(reservations.organizationId, ctx.organizationId),
        eq(reservations.unitId, unitId),
        eq(reservations.status, 'active'),
      ),
    )
  return Boolean(sale ?? hold)
}

/** The create input the flow would send, from the flow's own read and the shared maths. */
export async function saleInputOf(
  ctx: ServiceContext,
  seed: SaleSeed,
  ids: { unitId: string; contactId: string },
  today: string,
): Promise<CreateSubscriptionParsed> {
  const draft = await subscriptionDraft(ctx, ids, today)
  const plan = draft.plans.find((p) => p.name === seed.plan)
  if (!draft.priceList || !draft.listPrice || !plan) {
    throw new Error(`Seed sale not priced: ${seed.project} ${seed.unit} on ${seed.plan}`)
  }
  const discount = seed.discount
    ? {
        kind: 'percent' as const,
        value: seed.discount.percent,
        reason: seed.discount.reason,
        note: null,
      }
    : null
  const lines = contractPrice({
    listPrice: draft.listPrice,
    discountAmount: discountAmount(draft.listPrice, discount),
    planChangePercent: plan.priceChangePercent,
  })
  const rate = seed.fx?.rate ?? null
  const inCurrency = (ngn: string) => (rate ? foreignAmount(ngn, rate) : ngn)
  const currency = seed.fx?.currency ?? 'NGN'
  const deposit = { by: 'percent' as const, percent: plan.depositMinPercent }
  const built = buildSchedule(
    scheduleInput.parse({
      contractPrice: inCurrency(lines.contractPriceNgn),
      currency,
      ngnRate: rate,
      depositMinPercent: plan.depositMinPercent,
      maxMonths: plan.maxMonths,
      deposit,
      months: plan.maxMonths,
      depositDueOn: draft.offerValidUntil,
      charges: draft.charges.map((c) => ({
        label: c.name,
        amount: inCurrency(c.amountNgn),
        due: c.due,
      })),
    }),
  )
  if (built.errors.length) throw new Error(`Seed schedule: ${built.errors[0]?.message}`)
  return createSubscriptionInput.parse({
    ...ids,
    priceListId: draft.priceList.id,
    listPrice: draft.listPrice,
    discount,
    currency,
    fx: seed.fx ? { rate: seed.fx.rate, source: 'cbn_official', date: today } : null,
    plan: { templateId: plan.id, deposit, months: plan.maxMonths },
    scheduleDigest: built.digest,
    emailLetter: false,
    approvalReason: seed.discount?.why ?? null,
  })
}

/** The sample terms, before any letter is issued; a project that has terms keeps its own. */
async function seedLetterTerms(ctx: ServiceContext) {
  for (const t of LETTER_TERMS_SEED) {
    const [p] = await ctx.db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.organizationId, ctx.organizationId), eq(projects.name, t.project)))
    if (!p) continue
    await ctx.db
      .insert(projectLetterTerms)
      .values({
        organizationId: ctx.organizationId,
        projectId: p.id,
        body: t.body,
        updatedByUserId: ctx.user.id,
      })
      .onConflictDoNothing()
  }
}

export async function seedSubscriptions(
  db: DbOrTx,
  input: SubscriptionsSeedInput,
): Promise<SubscriptionsSeedResult> {
  assertLocalOnly({ ...env, CI: process.env.CI })
  const ctx = await seedContextOf(db, input)
  const today = input.today ?? lagosTodayIso()
  const now = input.now ?? new Date()
  // Seeds never email: the letters are stored for download only.
  const mailer = createMemoryTransport()
  const out: SubscriptionsSeedResult = { offered: 0, pending: 0, reserved: 0 }
  await seedLetterTerms(ctx)
  for (const seed of SALE_SEEDS) {
    const ids = await unitAndBuyer(ctx, seed.project, seed.unit, seed.buyer)
    if (await taken(ctx, ids.unitId)) continue
    const sale = await saleInputOf(ctx, seed, ids, today)
    const made = await createSubscription(ctx, sale, { mailer }, { now, today })
    if (made.status === 'created') out.offered++
    else out.pending++
  }
  const r = RESERVATION_SEED
  const ids = await unitAndBuyer(ctx, r.project, r.unit, r.buyer)
  if (!(await taken(ctx, ids.unitId))) {
    // Reserved earlier, so the hold ends `endsInHours` from now.
    const { holdHours } = await salesRules(db, input.organizationId)
    const since = new Date(now.getTime() - (holdHours - r.endsInHours) * 3_600_000)
    await reserve(
      ctx,
      { unitId: ids.unitId, buyer: { contactId: ids.contactId }, note: r.note },
      { now: since, today },
    )
    out.reserved++
  }
  return out
}
