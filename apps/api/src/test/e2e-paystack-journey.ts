import { and, asc, eq, sql } from 'drizzle-orm'
import { createElement } from 'react'
import type { Db } from '@/db/client'

/*
 * The steps of J-FIN-02 step 1 that happen off screen (Finance slice 11 PR 5), for
 * `paystack-state <orgId> …` (e2e-paystack.ts):
 *  - `new-sale`: a buyer's first naira sale after the connection is live (Obinna Uzor, A-07).
 *  - `sweep`: one run of `finance paystack-sweep` for this organization only. The CLI sweeps every
 *    organization; specs share one database, and another spec's world must not be swept by a
 *    second fake Paystack (its numbers and limits live in the API's process).
 *  - `documents <subscriptionId>`: the words of the sale's statement drawn now and of each letter
 *    of offer as stored. The PDF holds glyph ids, so its words are read from the document tree
 *    the renderer is given (`pdf-text.ts`).
 */

export const NEW_BUYER = 'Obinna Uzor'

async function memberOf(db: Db, organizationId: string, role: string) {
  const schema = await import('@/db/schema')
  const [u] = await db
    .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
    .from(schema.members)
    .innerJoin(schema.users, eq(schema.users.id, schema.members.userId))
    .innerJoin(schema.roles, eq(schema.roles.id, schema.members.roleId))
    .where(and(eq(schema.members.organizationId, organizationId), eq(schema.roles.key, role)))
    .orderBy(asc(schema.members.createdAt))
    .limit(1)
  if (!u) throw new Error(`No ${role} in the organization`)
  return u
}

async function newSale(db: Db, organizationId: string) {
  const f = await import('./factories')
  const { seedContextOf, unitAndBuyer, saleInputOf } = await import('@/db/seed-subscriptions')
  const { createSubscription } = await import('@/modules/sales/subscription-create')
  const { createMemoryTransport } = await import('@/email/transports/memory')
  const { lagosIsoDate } = await import('@/lib/format')
  const { env } = await import('@/env')
  const { createStorage } = await import('@/storage')
  const owner = await memberOf(db, organizationId, 'owner')
  const grace = await memberOf(db, organizationId, 'sales')
  const org = { id: organizationId, owner: owner as never }
  const buyer = await f.createBuyer(db, org, {
    name: NEW_BUYER,
    phone: '+2348030000020',
    email: 'obinna.uzor@example.com',
    country: 'NG',
  })
  await f.createKyc(db, org, buyer, { savedBy: grace, status: 'verified' })
  const ctx = await seedContextOf(db, { organizationId, grace, storage: createStorage(env) })
  const today = lagosIsoDate(new Date())
  const seed = {
    buyer: NEW_BUYER,
    project: 'Victoria Gardens Phase 2',
    unit: 'A-07',
    plan: '12 months',
  }
  const ids = await unitAndBuyer(ctx, seed.project, seed.unit, NEW_BUYER)
  const sale = await saleInputOf(ctx, seed, ids, today)
  await createSubscription(
    ctx,
    sale,
    { mailer: createMemoryTransport() },
    { now: new Date(), today },
  )
  const [row] = (
    await db.execute<{ id: string }>(sql`select id from subscriptions
      where organization_id = ${organizationId} and contact_id = ${buyer.id}`)
  ).rows
  if (!row) throw new Error('The new sale was not made')
  return { subscriptionId: row.id, buyer: NEW_BUYER }
}

/** `finance paystack-sweep`'s steps (platform/cli/finance.ts) for one organization. */
async function sweep(db: Db, organizationId: string) {
  const { env } = await import('@/env')
  const { createPaystack } = await import('@/integrations/paystack/transport')
  const { availabilityForOrganization } = await import('@/platform/snapshot')
  const { companiesDue, seedNeeded } = await import(
    '@/modules/finance/paystack/virtual-accounts/needed'
  )
  const { runVirtualAccounts } = await import('@/modules/finance/paystack/virtual-accounts/runner')
  if (!(await availabilityForOrganization(db, organizationId)).has('finance.paystack')) {
    throw new Error('Paystack is off for this organization')
  }
  const transport = createPaystack(env)
  const queued = (await seedNeeded(db, organizationId)).inserted
  let assigned = 0
  let failed = 0
  for (const entityId of await companiesDue(db, organizationId, new Date())) {
    const run = await runVirtualAccounts(db, organizationId, entityId, { transport })
    assigned += run.assigned
    failed += run.failed
  }
  return { queued, assigned, failed }
}

async function documents(db: Db, organizationId: string, subscriptionId: string | undefined) {
  if (!subscriptionId) throw new Error('documents needs a sale')
  const schema = await import('@/db/schema')
  const { StatementDocument } = await import('@/documents/pdf/statement')
  const { loadStatementForSystem } = await import('@/modules/payments/statement/statement-snapshot')
  const { LETTER_KINDS } = await import('@/modules/sales/letter-kinds')
  const { lagosIsoDate } = await import('@/lib/format')
  const { pdfText } = await import('./pdf-text')
  const [org] = await db
    .select({ id: schema.organizations.id, name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId))
  if (!org) throw new Error('No organization')
  const { snapshot } = await loadStatementForSystem(
    db,
    org,
    subscriptionId,
    lagosIsoDate(new Date()),
  )
  const statement = pdfText(createElement(StatementDocument, { snapshot, logo: null }))
  const stored = await db
    .select({ snapshot: schema.salesDocuments.snapshot })
    .from(schema.salesDocuments)
    .where(
      and(
        eq(schema.salesDocuments.organizationId, organizationId),
        eq(schema.salesDocuments.subscriptionId, subscriptionId),
        eq(schema.salesDocuments.kind, 'letter_of_offer'),
      ),
    )
    .orderBy(asc(schema.salesDocuments.version))
  const letters = stored.map((l) => {
    const read = LETTER_KINDS.letter_of_offer.read(l.snapshot)
    if (!read) throw new Error('A stored letter of offer does not read')
    return pdfText(read.document(null, false))
  })
  return { statement, letters }
}

export function paystackJourney(
  db: Db,
  organizationId: string,
  [state, arg]: (string | undefined)[],
): Promise<unknown> | null {
  if (state === 'new-sale') return newSale(db, organizationId)
  if (state === 'sweep') return sweep(db, organizationId)
  if (state === 'documents') return documents(db, organizationId, arg)
  return null
}
