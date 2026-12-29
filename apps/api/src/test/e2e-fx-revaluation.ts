import { endSubscriptionInput, lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { Db } from '@/db/client'

/*
 * The revaluation e2e world (Finance slice 7 plan §9, J-FIN-04 and J-FIN-08 step 2), on top of
 * the `receipts` fixture (the golden thread's companies and people, Parkview's Access GBP account
 * ··7890, Chidi Eze's pound sale on B-02 still offered). Fixed dates, so October and November
 * 2026 have ended whenever the suite runs after 1 Dec 2026. All figures fictional.
 *  - Parkview Residences SPV Ltd's books start 30 Sep 2026, catch-up finished.
 *  - Temitope Ogunleye buys B-05 in pounds at ₦1,960/£: £12,600.00 received 5 Oct into Access GBP,
 *    then the sale is cancelled on 20 Oct through Grace's request and Aisha's and Olumide's
 *    approvals; Parkview keeps 10%, so £11,340.00 (₦22,226,400.00) is refunds payable.
 *  - Chidi Eze pays his £12,600.00 deposit on 12 Oct at ₦1,960/£: Access GBP holds £25,200.00,
 *    carried at ₦49,392,000.00.
 *  - One CBN GBP rate, ₦1,975.00 on Fri 30 Oct 2026, added by Aisha; none in November.
 * At 31 Oct 2026 the run moves Access GBP +₦378,000.00 and SUB-… refunds payable −₦170,100.00:
 * a ₦207,900.00 gain to 7110.
 */

export const FX_WORLD = {
  start: '2026-09-30',
  october: '2026-10-31',
  november: '2026-11-30',
  rateOn: '2026-10-30',
  rate: '1975',
  saleRate: '1960',
  account: '1234567890',
} as const

type Person = { id: string; name: string; email: string }

/** Days from `day` to Lagos today, so a sale made today can be moved back to it. */
const daysSince = (day: string) =>
  Math.round((Date.parse(`${lagosTodayIso()}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 864e5)

export async function fxRevaluationExtras(
  db: Db,
  input: { organizationId: string; aisha: Person; grace: Person; owner: Person },
): Promise<{ parkview: { id: string; name: string } }> {
  const { organizationId } = input
  const { seedContextOf, saleInputOf, unitAndBuyer } = await import('@/db/seed-subscriptions')
  const { moveSaleBack, record, saleOn } = await import('@/db/seed-receipts')
  const { createStorage } = await import('@/storage')
  const { env } = await import('@/env')
  const { entities } = await import('@/db/schema')
  const { and, eq } = await import('drizzle-orm')
  const f = await import('./factories')
  const { syncSystemRoles } = await import('@/access/system-roles')

  const storage = createStorage(env)
  const ctx = (p: Person) => seedContextOf(db, { organizationId, grace: p, storage })
  const aisha = await ctx(input.aisha)
  const grace = await ctx(input.grace)
  const owner = await ctx(input.owner)
  const [parkview] = await db
    .select({ id: entities.id, name: entities.name })
    .from(entities)
    .where(
      and(
        eq(entities.organizationId, organizationId),
        eq(entities.name, 'Parkview Residences SPV Ltd'),
      ),
    )
  if (!parkview) throw new Error('No Parkview company')
  const org = {
    id: organizationId,
    name: 'FX revaluation',
    roleIds: await syncSystemRoles(db, organizationId),
    owner: input.owner as never,
    ownerMemberId: '',
  } as Parameters<typeof f.startBooks>[1]
  await f.startBooks(db, org, parkview.id, { startOn: FX_WORLD.start })
  await db.execute(sql`update books_settings set catch_up_started_at = now(), catch_up_total = 0,
    catch_up_finished_at = now()
    where organization_id = ${organizationId} and entity_id = ${parkview.id}`)

  await femiCancelled({ aisha, grace, owner })

  // Chidi's sale was offered today: moved back so his deposit can be dated 12 Oct.
  const chidi = await saleOn(db, organizationId, 'B-02')
  await moveSaleBack(db, organizationId, chidi.id, daysSince('2026-10-01'))
  await record(aisha, {
    buyer: 'Chidi Eze',
    unit: 'B-02',
    amount: '12600.00',
    currency: 'GBP',
    method: 'foreign_transfer',
    account: FX_WORLD.account,
    reference: 'SWIFT-CE-12600',
    fx: { rate: FX_WORLD.saleRate },
    receivedOn: '2026-10-12',
  })

  const { addFxRateInput } = await import('@vento/shared')
  const { addFxRate } = await import('@/modules/ledger/fx/rates')
  await addFxRate(
    aisha,
    addFxRateInput.parse({
      currency: 'GBP',
      date: FX_WORLD.rateOn,
      rate: FX_WORLD.rate,
      source: 'cbn_official',
    }),
    lagosTodayIso(),
  )
  return { parkview }

  /** Temitope Ogunleye's pound sale on B-05: paid 5 Oct, cancelled 20 Oct with 10% kept. */
  async function femiCancelled(people: Record<'aisha' | 'grace' | 'owner', ServiceContext>) {
    const { createSubscription } = await import('@/modules/sales/subscription-create')
    const { createMemoryTransport } = await import('@/email/transports/memory')
    const { endSubscription } = await import('@/modules/sales/ending/end')
    const { decide } = await import('@/approvals/engine')
    const { approvalPlugins } = await import('@/approvals/registry')
    const { subscriptions } = await import('@/db/schema')
    const today = lagosTodayIso()
    const seed = {
      buyer: 'Temitope Ogunleye',
      project: 'Parkview Residences',
      unit: 'B-05',
      plan: '12 months',
      fx: { currency: 'GBP' as const, rate: FX_WORLD.saleRate },
    }
    // A buyer of her own (fictional), so no other fixture's story is borrowed.
    const { createBuyer } = await import('@/modules/sales/buyers.service')
    const { newBuyerInput } = await import('@vento/shared')
    await createBuyer(
      people.grace,
      newBuyerInput.parse({
        kind: 'individual',
        name: seed.buyer,
        phone: '+447700900461',
        email: 'temitope.ogunleye@example.com',
        country: 'GB',
        city: 'London',
      }),
    )
    const ids = await unitAndBuyer(people.grace, seed.project, seed.unit, seed.buyer)
    const made = await createSubscription(
      people.grace,
      await saleInputOf(people.grace, seed, ids, today),
      { mailer: createMemoryTransport() },
      { today, now: new Date() },
    )
    if (made.status !== 'created') throw new Error('Temitope Ogunleye’s sale was not created')
    const saleId = made.subscription.id
    await moveSaleBack(db, organizationId, saleId, daysSince('2026-10-01'))
    await record(people.aisha, {
      buyer: seed.buyer,
      unit: seed.unit,
      amount: '12600.00',
      currency: 'GBP',
      method: 'foreign_transfer',
      account: FX_WORLD.account,
      reference: 'SWIFT-FA-12600',
      fx: { rate: FX_WORLD.saleRate },
      receivedOn: '2026-10-05',
    })
    await parkviewTerms(people.owner)
    const [s] = await db
      .select({ version: subscriptions.version })
      .from(subscriptions)
      .where(eq(subscriptions.id, saleId))
    if (!s) throw new Error('Temitope Ogunleye’s sale is missing')
    const asked = await endSubscription(
      people.grace,
      endSubscriptionInput.parse({
        subscriptionId: saleId,
        expectedVersion: s.version,
        kind: 'cancelled',
        reason: 'buyer_asked',
        note: 'Relocating abroad; asked to cancel',
        effectiveOn: '2026-10-20',
        expectedReceived: '12600.00',
      }),
      today,
    )
    if (!asked.requestId)
      throw new Error('Temitope Ogunleye’s cancellation was not sent for approval')
    for (const approver of [people.aisha, people.owner]) {
      await decide(approver, { requestId: asked.requestId, decision: 'approve' }, approvalPlugins())
    }
  }

  /** Parkview Residences keeps 10% on a cancellation (clause 9.1), 15% on a default. */
  async function parkviewTerms(ownerCtx: ServiceContext) {
    const { projects } = await import('@/db/schema')
    const { getLetterTerms, saveLetterTerms } = await import('@/modules/sales/letter-terms.service')
    const [p] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(eq(projects.organizationId, organizationId), eq(projects.name, 'Parkview Residences')),
      )
    if (!p) throw new Error('No Parkview Residences project')
    const now = await getLetterTerms(ownerCtx, p.id)
    await saveLetterTerms(ownerCtx, {
      projectId: p.id,
      expectedVersion: now.version,
      body: now.body,
      refund: {
        onCancel: { percent: '10.00', clause: '9.1' },
        onDefault: { percent: '15.00', clause: '9.2' },
      },
    })
  }
}
