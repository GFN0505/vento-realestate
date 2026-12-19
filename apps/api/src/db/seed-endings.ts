import {
  addDays,
  endSubscriptionInput,
  lagosTodayIso,
  recordRefundPaymentInput,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import { createMemoryTransport } from '@/email/transports/memory'
import { env } from '@/env'
import { assertLocalOnly } from '@/lib/local-only'
import { recordRefundPayment } from '@/modules/payments/refunds/refund-payments.service'
import { endSubscription } from '@/modules/sales/ending/end'
import { getLetterTerms, saveLetterTerms } from '@/modules/sales/letter-terms.service'
import { createSubscription } from '@/modules/sales/subscription-create'
import type { Storage } from '@/storage'
import type { DbOrTx } from './client'
import { projects, refundPayments, refunds, subscriptions } from './schema'
import { FEMI_ENDING, LEKKI_REFUND_TERMS, YUSUF_OFFER } from './seed-endings-data'
import { accountId, moveSaleBack, record } from './seed-receipts'
import { type Person, saleInputOf, seedContextOf, taken, unitAndBuyer } from './seed-subscriptions'
import type { SaleSeed } from './seed-subscriptions-data'

// The golden thread's endings (Sales slice 7 plan §7), through the real services with a fixed
// clock: Lekki Pearl's refund terms (Olumide), Femi Adebayo's C-12 sale defaulted 30 days ago
// (Grace asks, Aisha then Olumide approve) with ₦10m of its refund paid back (Aisha), and Yusuf
// Bello's B-07 offer from yesterday with nothing received, for the e2e to cancel. Nothing is
// emailed. Run after seed-allocations.ts. Idempotent: terms already set, a sale already made on
// the unit for that buyer, and a payment already recorded under its key are left alone.

export type EndingsSeedInput = {
  organizationId: string
  grace: Person
  aisha: Person
  owner: Person
  storage: Storage
  today?: string
  now?: Date
}

export type EndingsSeedResult = {
  terms: number
  ended: number
  refundPayments: number
  offered: number
}

async function setLekkiTerms(owner: ServiceContext): Promise<number> {
  const [p] = await owner.db
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, owner.organizationId),
        eq(projects.name, LEKKI_REFUND_TERMS.project),
      ),
    )
  if (!p) throw new Error(`Seed project missing: ${LEKKI_REFUND_TERMS.project}`)
  const now = await getLetterTerms(owner, p.id)
  const { onCancel, onDefault } = LEKKI_REFUND_TERMS
  if (
    now.refund.onCancel.percent === onCancel.percent &&
    now.refund.onDefault.percent === onDefault.percent
  ) {
    return 0
  }
  await saveLetterTerms(owner, {
    projectId: p.id,
    expectedVersion: now.version,
    body: now.body,
    refund: { onCancel, onDefault },
  })
  return 1
}

/** A sale already made on this unit for this buyer, in any status (so a re-seed skips it). */
async function madeBefore(ctx: ServiceContext, ids: { unitId: string; contactId: string }) {
  const [s] = await ctx.db
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.organizationId, ctx.organizationId),
        eq(subscriptions.unitId, ids.unitId),
        eq(subscriptions.contactId, ids.contactId),
      ),
    )
  return s?.id ?? null
}

/** Makes the sale through the flow today, then moves it back `daysAgo` days (seed-only). */
async function saleMade(
  grace: ServiceContext,
  seed: SaleSeed,
  daysAgo: number,
  clock: { today: string; now: Date },
): Promise<{ id: string; made: boolean }> {
  const ids = await unitAndBuyer(grace, seed.project, seed.unit, seed.buyer)
  const there = await madeBefore(grace, ids)
  if (there) return { id: there, made: false }
  if (await taken(grace, ids.unitId)) throw new Error(`Seed unit taken: ${seed.unit}`)
  const input = await saleInputOf(grace, seed, ids, clock.today)
  const made = await createSubscription(grace, input, { mailer: createMemoryTransport() }, clock)
  if (made.status !== 'created') throw new Error(`Seed sale not created: ${seed.unit}`)
  if (daysAgo > 0) {
    await moveSaleBack(grace.db, grace.organizationId, made.subscription.id, daysAgo)
  }
  return { id: made.subscription.id, made: true }
}

async function versionOf(db: DbOrTx, id: string): Promise<number> {
  const [s] = await db
    .select({ version: subscriptions.version })
    .from(subscriptions)
    .where(eq(subscriptions.id, id))
  if (!s) throw new Error('Seed sale missing')
  return s.version
}

/** Femi Adebayo: paid, defaulted through two approvals, refund part paid. */
async function femi(
  people: { grace: ServiceContext; aisha: ServiceContext; owner: ServiceContext },
  clock: { today: string; now: Date },
) {
  const f = FEMI_ENDING
  const sale = await saleMade(people.grace, f.sale, f.madeDaysAgo, clock)
  const out = { ended: 0, refundPayments: 0 }
  if (sale.made) {
    for (const r of f.receipts) {
      await record(people.aisha, {
        buyer: f.sale.buyer,
        unit: f.sale.unit,
        amount: r.amount,
        currency: 'NGN',
        method: 'bank_transfer',
        account: f.account,
        reference: r.reference,
        receivedOn: addDays(clock.today, -r.daysAgo),
      })
    }
    const asked = await endSubscription(
      people.grace,
      endSubscriptionInput.parse({
        subscriptionId: sale.id,
        expectedVersion: await versionOf(people.grace.db, sale.id),
        kind: 'defaulted',
        reason: 'missed_payments',
        note: f.note,
        effectiveOn: addDays(clock.today, -f.endedDaysAgo),
        expectedReceived: f.received,
      }),
      clock.today,
    )
    if (!asked.requestId) throw new Error('Femi Adebayo’s default was not sent for approval')
    for (const approver of [people.aisha, people.owner]) {
      await decide(approver, { requestId: asked.requestId, decision: 'approve' }, approvalPlugins())
    }
    out.ended = 1
  }
  const [refund] = await people.aisha.db
    .select({ id: refunds.id, entityId: refunds.entityId })
    .from(refunds)
    .where(eq(refunds.subscriptionId, sale.id))
  if (!refund) throw new Error('Femi Adebayo’s refund is missing')
  const p = f.refundPayment
  const [paid] = await people.aisha.db
    .select({ id: refundPayments.id })
    .from(refundPayments)
    .where(
      and(
        eq(refundPayments.organizationId, people.aisha.organizationId),
        eq(refundPayments.requestKey, p.requestKey),
      ),
    )
  if (paid) return out
  await recordRefundPayment(
    people.aisha,
    recordRefundPaymentInput.parse({
      refundId: refund.id,
      amount: p.amount,
      paidOn: addDays(clock.today, -p.daysAgo),
      collectionAccountId: await accountId(
        people.aisha.db,
        people.aisha.organizationId,
        refund.entityId,
        f.account,
      ),
      bankReference: p.reference,
      requestKey: p.requestKey,
    }),
    clock.today,
  )
  out.refundPayments = 1
  return out
}

export async function seedEndings(db: DbOrTx, input: EndingsSeedInput): Promise<EndingsSeedResult> {
  assertLocalOnly({ ...env, CI: process.env.CI })
  const clock = { today: input.today ?? lagosTodayIso(), now: input.now ?? new Date() }
  const base = { organizationId: input.organizationId, storage: input.storage }
  const people = {
    grace: await seedContextOf(db, { ...base, grace: input.grace }),
    aisha: await seedContextOf(db, { ...base, grace: input.aisha }),
    owner: await seedContextOf(db, { ...base, grace: input.owner }),
  }
  const terms = await setLekkiTerms(people.owner)
  const ended = await femi(people, clock)
  const yusuf = await saleMade(people.grace, YUSUF_OFFER, 1, clock)
  return { terms, ...ended, offered: yusuf.made ? 1 : 0 }
}
