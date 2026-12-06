import { addDays, type createPoInput, toMoneyString } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import { loadMembership, type ServiceContext } from '@/access/context'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import { env } from '@/env'
import { raiseCounter } from '@/lib/counters'
import { lagosIsoDate } from '@/lib/format'
import { assertLocalOnly } from '@/lib/local-only'
import { cancelPo, closePo, createPo, sendPo } from '@/modules/projects/po.service'
import { createRequest } from '@/modules/projects/requests.service'
import { availabilityForOrganization } from '@/platform/snapshot'
import type { Storage } from '@/storage'
import type { DbOrTx } from './client'
import {
  boqItems,
  contacts,
  projectPhases,
  projects,
  purchaseOrders,
  vendorProfiles,
} from './schema'
import { HISTORY_POS, type HistoryPo } from './seed-purchasing-data'
import { seedReceiving } from './seed-receiving'

// The golden thread's requests and purchase orders (plan §10, PR 4): six history POs on Victoria
// Gardens Phase 2 (BUA ×3, one closed short; steel through Finance; sand; roofing cancelled),
// then MR-0012 by Halima and PO-0007 to BUA, sent by Kunle and approved by Aisha then Olumide.
// Through the real services and the approvals engine, dated back from the run day. Run after
// seed-procurement.ts. Idempotent: stops when PO-0007 exists. Goods received follow
// (seed-receiving.ts), idempotent on their own.

type Person = { id: string; name: string; email: string }

export type PurchasingSeedInput = {
  organizationId: string
  kunle: Person
  halima: Person
  aisha: Person
  owner: Person
  storage: Storage
  /** The run's clock; tests pin it. */
  now?: Date
}

const PROJECT = 'Victoria Gardens Phase 2'
const REASON = 'Substructure pour, as planned in the programme'

async function contextOf(
  tx: DbOrTx,
  input: PurchasingSeedInput,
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

async function idOf(tx: DbOrTx, organizationId: string, table: 'project' | 'vendor', name: string) {
  const [row] =
    table === 'project'
      ? await tx
          .select({ id: projects.id })
          .from(projects)
          .where(and(eq(projects.organizationId, organizationId), eq(projects.name, name)))
      : await tx
          .select({ id: contacts.id })
          .from(contacts)
          .innerJoin(
            vendorProfiles,
            and(
              eq(vendorProfiles.organizationId, contacts.organizationId),
              eq(vendorProfiles.contactId, contacts.id),
            ),
          )
          .where(and(eq(contacts.organizationId, organizationId), eq(contacts.name, name)))
  if (!row) throw new Error(`Seed ${table} missing: ${name}`)
  return row.id
}

/** The BoQ item by description, with what a PO line copies from it. */
async function itemOf(
  tx: DbOrTx,
  organizationId: string,
  projectId: string,
  description: string,
): Promise<{ id: string; phaseId: string; unit: string; materialId: string | null }> {
  const [row] = await tx
    .select({
      id: boqItems.id,
      phaseId: boqItems.phaseId,
      unit: boqItems.unit,
      materialId: boqItems.materialId,
    })
    .from(boqItems)
    .where(
      and(
        eq(boqItems.organizationId, organizationId),
        eq(boqItems.projectId, projectId),
        eq(boqItems.description, description),
      ),
    )
  if (!row) throw new Error(`Seed BoQ item missing: ${description}`)
  return row
}

type Contexts = Record<'kunle' | 'halima' | 'aisha' | 'owner', ServiceContext>

/** Approves every step of a waiting PO, as each approver in turn. */
async function approveAll(requestId: string, by: readonly ServiceContext[]): Promise<void> {
  for (const approver of by) {
    await decide(approver, { requestId, decision: 'approve' }, approvalPlugins())
  }
}

async function historyPo(
  tx: DbOrTx,
  ctx: Contexts,
  input: PurchasingSeedInput,
  projectId: string,
  spec: HistoryPo,
  today: string,
): Promise<void> {
  const day = addDays(today, -spec.daysAgo)
  const phases = await tx
    .select({ id: projectPhases.id, phase: projectPhases.phase })
    .from(projectPhases)
    .where(
      and(
        eq(projectPhases.organizationId, input.organizationId),
        eq(projectPhases.projectId, projectId),
      ),
    )
  const item: { id: string | null; phaseId: string; unit: string; materialId: string | null } =
    typeof spec.item === 'string'
      ? await itemOf(tx, input.organizationId, projectId, spec.item)
      : {
          id: null,
          phaseId: phases.find((p) => p.phase === (spec.item as { phase: string }).phase)?.id ?? '',
          unit: spec.item.unit,
          materialId: null,
        }
  const po = await createPo(
    ctx.kunle,
    {
      projectId,
      vendorId: await idOf(tx, input.organizationId, 'vendor', spec.vendor),
      deliverBy: addDays(day, 5),
      paymentTerms: spec.paymentTerms ?? null,
      lines: [
        {
          boqItemId: item.id,
          phaseId: item.phaseId,
          kind: 'goods',
          description: spec.description,
          unit: item.unit,
          quantity: spec.quantity,
          rate: toMoneyString(spec.rate),
          materialId: item.materialId,
        },
      ],
    },
    day,
  )
  if (spec.end === 'cancelled') {
    await cancelPo(ctx.kunle, { id: po.id, reason: spec.reason ?? 'Not needed' })
    return
  }
  const sent = await sendPo(
    ctx.kunle,
    { id: po.id, expectedVersion: po.version, reason: REASON },
    day,
  )
  if (sent.outcome === 'waiting' && sent.po.waiting) {
    await approveAll(sent.po.waiting.requestId, [ctx.aisha, ctx.owner].slice(0, spec.steps ?? 1))
  }
  if (spec.end === 'closed') {
    await closePo(ctx.kunle, { id: po.id, reason: spec.reason ?? 'Closed' })
  }
}

export async function seedPurchasing(
  db: DbOrTx,
  input: PurchasingSeedInput,
): Promise<{ purchaseOrders: number; requests: number; receipts: number }> {
  assertLocalOnly({ ...env, CI: process.env.CI })
  const now = input.now ?? new Date()
  const today = lagosIsoDate(now)
  return db.transaction(async (tx) => {
    const ctx: Contexts = {
      kunle: await contextOf(tx, input, input.kunle),
      halima: await contextOf(tx, input, input.halima),
      aisha: await contextOf(tx, input, input.aisha),
      owner: await contextOf(tx, input, input.owner),
    }
    const [done] = await tx
      .select({ id: purchaseOrders.id })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.organizationId, input.organizationId),
          eq(purchaseOrders.reference, 'PO-0007'),
        ),
      )
    // A database seeded before goods received (PR 6) still gets its deliveries.
    if (done) return { purchaseOrders: 0, requests: 0, receipts: await seedReceiving(tx, ctx) }
    const vg = await idOf(tx, input.organizationId, 'project', PROJECT)
    for (const spec of HISTORY_POS) await historyPo(tx, ctx, input, vg, spec, today)
    // MR-0012: the eleven before it were raised by phone before Vento (the golden thread's number).
    await raiseCounter(tx, input.organizationId, 'material_request', 11)
    const cement = await itemOf(tx, input.organizationId, vg, 'Cement for foundations, Block C (3)')
    const mr = await createRequest(
      ctx.halima,
      {
        projectId: vg,
        neededBy: addDays(today, 3),
        note: 'For the raft foundation pour, Block C',
        lines: [{ boqItemId: cement.id, quantity: '2000.000' }],
      },
      today,
    )
    const line = mr.lines[0]
    if (!line) throw new Error('MR-0012 has no line')
    const po7: z.output<typeof createPoInput> = {
      projectId: vg,
      vendorId: await idOf(tx, input.organizationId, 'vendor', 'BUA Distributors Ltd'),
      deliverBy: addDays(today, 3),
      siteContactName: 'Halima Yusuf',
      lines: [
        {
          requestLineId: line.id,
          boqItemId: cement.id,
          phaseId: cement.phaseId,
          kind: 'goods',
          description: 'Cement 42.5R, 50 kg',
          unit: cement.unit,
          quantity: '2000.000',
          rate: '9800.00',
          materialId: cement.materialId,
        },
      ],
    }
    const po = await createPo(ctx.kunle, po7, today)
    const sent = await sendPo(
      ctx.kunle,
      { id: po.id, expectedVersion: po.version, reason: REASON },
      today,
    )
    if (sent.po.waiting) await approveAll(sent.po.waiting.requestId, [ctx.aisha, ctx.owner])
    const receipts = await seedReceiving(tx, ctx)
    return { purchaseOrders: HISTORY_POS.length + 1, requests: 1, receipts }
  })
}
