import { addDays, unitRunInput } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { loadMembership, type ServiceContext } from '@/access/context'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import { env } from '@/env'
import { lagosIsoDate } from '@/lib/format'
import { assertLocalOnly } from '@/lib/local-only'
import { createPriceList, sendPriceList } from '@/modules/sales/price-lists.service'
import { bulkCreateUnits } from '@/modules/sales/units-create.service'
import { availabilityForOrganization } from '@/platform/snapshot'
import type { Storage } from '@/storage'
import type { DbOrTx } from './client'
import { projects, units, unitTypes } from './schema'
import { SALES_SEEDS, type SalesListSeed, type SalesProjectSeed } from './seed-sales-data'

// The golden thread's units and price lists (Sales plan §9): through the real services as Grace
// Umeh (bulk create, new price list, send) and Aisha Bello (the engine's decide), so audit,
// approvals and guards are what the app writes. Run after seed-projects.ts (and Land's
// encumbrances). Idempotent: a project that already has units is skipped.

type Person = { id: string; name: string; email: string }

export type SalesSeedInput = {
  organizationId: string
  grace: Person
  aisha: Person
  storage: Storage
}

const REASON = 'New phase of prices, agreed at the sales meeting'

async function contextOf(
  tx: DbOrTx,
  input: SalesSeedInput,
  person: Person,
): Promise<ServiceContext> {
  const membership = await loadMembership(tx, person.id, input.organizationId)
  if (membership?.organizationId !== input.organizationId) {
    throw new Error(`${person.name} is not a member of the seed organization`)
  }
  return {
    db: tx,
    organizationId: input.organizationId,
    organizationName: membership.organizationName,
    user: person,
    member: membership.member,
    sessionId: null,
    features: await availabilityForOrganization(tx, input.organizationId),
    storage: input.storage,
  }
}

async function projectId(tx: DbOrTx, organizationId: string, name: string): Promise<string> {
  const [row] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.organizationId, organizationId), eq(projects.name, name)))
  if (!row) throw new Error(`Seed project missing: ${name}`)
  return row.id
}

async function addUnits(ctx: ServiceContext, id: string, spec: SalesProjectSeed): Promise<number> {
  const out = await bulkCreateUnits(
    ctx,
    unitRunInput.parse({
      projectId: id,
      rows: spec.rows.map((r) => ({
        blockName: r.block,
        from: r.from,
        to: r.to,
        newTypeKey: r.type,
      })),
      newTypes: spec.types,
    }),
  )
  return out.created
}

async function addList(
  tx: DbOrTx,
  ctx: { grace: ServiceContext; aisha: ServiceContext },
  id: string,
  spec: SalesProjectSeed,
  list: SalesListSeed,
  today: string,
): Promise<void> {
  const types = await tx
    .select({ id: unitTypes.id, name: unitTypes.name })
    .from(unitTypes)
    .where(and(eq(unitTypes.organizationId, ctx.grace.organizationId), eq(unitTypes.projectId, id)))
  const typeId = (key: string) =>
    types.find((t) => t.name === spec.types.find((s) => s.key === key)?.name)?.id ?? ''
  const numbers = Object.keys(list.unitPrices ?? {})
  const unitRows = numbers.length
    ? await tx
        .select({ id: units.id, number: units.number })
        .from(units)
        .where(and(eq(units.projectId, id), inArray(units.number, numbers)))
    : []
  const draft = await createPriceList(
    ctx.grace,
    {
      projectId: id,
      name: list.name,
      effectiveFrom: addDays(today, list.inDays),
      note: null,
      prices: Object.entries(list.prices).map(([key, price]) => ({
        typeId: typeId(key),
        price: `${price}.00`,
      })),
      unitPrices: unitRows.map((u) => ({
        unitId: u.id,
        price: `${list.unitPrices?.[u.number] ?? '0'}.00`,
      })),
      charges: list.legalFee
        ? [
            {
              name: 'Legal fee',
              basis: 'percent',
              amount: null,
              percent: '5.0000',
              due: 'with_deposit',
            },
          ]
        : [],
    },
    today,
  )
  const sent = await sendPriceList(
    ctx.grace,
    { id: draft.id, expectedVersion: draft.version, reason: REASON },
    today,
  )
  const requestId = sent.list.waiting?.requestId
  if (requestId && !list.waits) {
    await decide(ctx.aisha, { requestId, decision: 'approve' }, approvalPlugins())
  }
}

export async function seedSales(
  db: DbOrTx,
  input: SalesSeedInput,
  now: Date = new Date(),
): Promise<{ units: number; priceLists: number }> {
  assertLocalOnly({ ...env, CI: process.env.CI })
  const today = lagosIsoDate(now)
  const ctx = {
    grace: await contextOf(db, input, input.grace),
    aisha: await contextOf(db, input, input.aisha),
  }
  let added = 0
  let lists = 0
  for (const spec of SALES_SEEDS) {
    const id = await projectId(db, input.organizationId, spec.project)
    const [has] = await db
      .select({ id: units.id })
      .from(units)
      .where(eq(units.projectId, id))
      .limit(1)
    if (has) continue
    added += await addUnits(ctx.grace, id, spec)
    for (const list of spec.lists) {
      await addList(db, ctx, id, spec, list, today)
      lists += 1
    }
  }
  return { units: added, priceLists: lists }
}
