import {
  Decimal,
  type DeliveryLine,
  type PurchaseOrderStatus,
  type Unbilled,
  type UnbilledLine,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { notFound } from '@/lib/errors'
import { inCompanies } from './scope'

// Unbilled goods (Finance slice 8 plan §5, decision 0079): per PO line, what live deliveries
// accepted, what approved bills took (billed) and what drafts and waiting bills hold (held, Q5),
// and so what is still available. `excludeBillId` leaves out the draft being edited, so its own
// takes count as available to it. One query for the lines and one for the deliveries.

export type PoHead = {
  id: string
  reference: string
  status: PurchaseOrderStatus
  entityId: string
  vendorId: string
  projectId: string
  projectName: string
  vatRate: string | null
}

type Ctx = Pick<ServiceContext, 'organizationId' | 'member'>

/**
 * The PO in the organization and the caller's companies; null otherwise. `lock` takes it FOR
 * UPDATE: a bill's write queues on the PO as goods received and its reversal do (plan §5 step 2).
 */
export async function poHead(
  tx: DbOrTx,
  ctx: Ctx,
  purchaseOrderId: string,
  lock = false,
): Promise<PoHead | null> {
  const result = await tx.execute<PoHead>(sql`
    select o.id, o.reference, o.status::text as status, o.entity_id as "entityId",
      o.vendor_id as "vendorId", o.project_id as "projectId", p.name as "projectName",
      o.vat_rate::text as "vatRate"
    from purchase_orders o
    join projects p on p.organization_id = o.organization_id and p.id = o.project_id
    where o.organization_id = ${ctx.organizationId} and o.id = ${purchaseOrderId}
      and ${inCompanies(ctx.member, sql`o.entity_id`)}
    ${lock ? sql`for update of o` : sql``}
  `)
  return result.rows[0] ?? null
}

/** One delivery line of the PO, with what other non-void bills take from it. */
export type Delivery = {
  id: string
  receiptId: string
  reference: string
  receivedOn: string
  purchaseOrderLineId: string
  accepted: string
  rate: string
  value: string
  billed: string
  held: string
  /** accepted − billed − held. */
  available: string
  order: number
}

type DeliveryRaw = Omit<Delivery, 'available' | 'order'>

/**
 * The PO's live delivery lines, oldest received first, with what non-void bills other than
 * `excludeBillId` take. Takes the lines FOR SHARE first when `lock` (id order: goods received's).
 */
export async function poDeliveries(
  tx: DbOrTx,
  organizationId: string,
  purchaseOrderId: string,
  options: { excludeBillId?: string | null; lock?: boolean } = {},
): Promise<Delivery[]> {
  if (options.lock) {
    await tx.execute(sql`
      select gl.id from goods_receipt_lines gl
      join goods_receipts g on g.organization_id = gl.organization_id and g.id = gl.receipt_id
      where gl.organization_id = ${organizationId} and gl.purchase_order_id = ${purchaseOrderId}
        and g.reversed_at is null
      order by gl.id
      for share of gl
    `)
  }
  const exclude = options.excludeBillId ?? null
  const result = await tx.execute<DeliveryRaw>(sql`
    select gl.id, gl.receipt_id as "receiptId", g.reference, g.received_on::text as "receivedOn",
      gl.purchase_order_line_id as "purchaseOrderLineId",
      gl.quantity_accepted::text as accepted, gl.rate::text, gl.value::text,
      coalesce(sum(t.quantity) filter (where v.status::text in ('approved', 'part_paid', 'paid')),
        0)::text as billed,
      coalesce(sum(t.quantity) filter (where v.status::text in ('draft', 'waiting')), 0)::text
        as held
    from goods_receipt_lines gl
    join goods_receipts g on g.organization_id = gl.organization_id and g.id = gl.receipt_id
    left join vendor_bill_receipt_lines t on t.organization_id = gl.organization_id
      and t.goods_receipt_line_id = gl.id
      and (${exclude}::uuid is null or t.bill_id <> ${exclude}::uuid)
    left join vendor_bills v on v.organization_id = t.organization_id and v.id = t.bill_id
      and v.status::text <> 'void'
    where gl.organization_id = ${organizationId} and gl.purchase_order_id = ${purchaseOrderId}
      and g.reversed_at is null
    group by gl.id, g.id
    order by g.received_on, g.received_at, g.id, gl.id
  `)
  return result.rows.map((r, order) => ({
    ...r,
    available: new Decimal(r.accepted).minus(r.billed).minus(r.held).toFixed(3),
    order,
  }))
}

/** The deliveries as the take maths reads them. */
export const asDeliveryLines = (deliveries: readonly Delivery[]): DeliveryLine[] =>
  deliveries.map((d) => ({
    id: d.id,
    receivedOn: d.receivedOn,
    order: d.order,
    reversed: false,
    available: d.available,
  }))

type LineRaw = {
  id: string
  position: number
  kind: UnbilledLine['kind']
  description: string
  unit: string
  phaseId: string
  phase: UnbilledLine['phase']['phase']
  rate: string
  ordered: string
}

const q3 = (v: string | Decimal) => new Decimal(v).toFixed(3)

/** The PO's lines with what is received, billed, held and available on each. */
export async function unbilledOf(
  tx: DbOrTx,
  organizationId: string,
  po: PoHead,
  deliveries: readonly Delivery[],
): Promise<Unbilled> {
  const result = await tx.execute<LineRaw>(sql`
    select l.id, l.position, l.kind::text as kind, l.description, l.unit, l.phase_id as "phaseId",
      ph.phase::text as phase, l.rate::text, l.quantity::text as ordered
    from purchase_order_lines l
    join project_phases ph on ph.organization_id = l.organization_id and ph.id = l.phase_id
    where l.organization_id = ${organizationId} and l.purchase_order_id = ${po.id}
    order by l.position
  `)
  const lines = result.rows.map((l): UnbilledLine => {
    const own = deliveries.filter((d) => d.purchaseOrderLineId === l.id)
    const sum = (pick: (d: Delivery) => string) =>
      own.reduce((t, d) => t.plus(pick(d)), new Decimal(0))
    return {
      purchaseOrderLineId: l.id,
      position: l.position,
      kind: l.kind,
      description: l.description,
      unit: l.unit,
      phase: { id: l.phaseId, phase: l.phase },
      rate: new Decimal(l.rate).toFixed(2),
      ordered: q3(l.ordered),
      received: q3(sum((d) => d.accepted)),
      billed: q3(sum((d) => d.billed)),
      held: q3(sum((d) => d.held)),
      available: q3(sum((d) => d.available)),
      deliveries: own.map((d) => ({
        goodsReceiptLineId: d.id,
        goodsReceiptId: d.receiptId,
        reference: d.reference,
        receivedOn: d.receivedOn,
        accepted: q3(d.accepted),
        available: q3(d.available),
      })),
    }
  })
  return {
    purchaseOrder: {
      id: po.id,
      reference: po.reference,
      status: po.status,
      entityId: po.entityId,
      vendorId: po.vendorId,
      project: { id: po.projectId, name: po.projectName },
    },
    lines,
    vatOnPoRate: po.vatRate,
  }
}

/**
 * `bills.unbilled`: Finance view, company-level (a member limited to projects sees no bills).
 * NOT_FOUND outside the organization or the caller's companies.
 */
export async function readUnbilled(
  ctx: Pick<ServiceContext, 'db' | 'organizationId' | 'member'>,
  input: { purchaseOrderId: string; excludeBillId?: string | undefined },
): Promise<Unbilled> {
  if (ctx.member.projectIds !== null) throw notFound()
  const po = await poHead(ctx.db, ctx, input.purchaseOrderId)
  if (!po) throw notFound()
  const deliveries = await poDeliveries(ctx.db, ctx.organizationId, po.id, {
    excludeBillId: input.excludeBillId ?? null,
  })
  return unbilledOf(ctx.db, ctx.organizationId, po, deliveries)
}
