import {
  BILL_VOID_ENDINGS,
  type Bill,
  type BillEvent,
  type BillLine,
  billDueWords,
  billLineAmount,
  billLineVat,
  Decimal,
  hasPermission,
  isBillOverdue,
  journalRef,
  lagosTodayIso,
  type PoMatch,
  rateDiffersText,
  toMoneyString,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { notFound } from '@/lib/errors'
import { withTaxFacts } from '../taxes/remitted'
import { paidOn } from './pay-facts'
import { billPaymentsOf } from './payments-read'
import { cameBackOf, voidRequestOf, waitingSteps } from './requests'
import { inCompanies } from './scope'
import { type Delivery, poDeliveries, poHead } from './unbilled'
import { vendorTaxSummaryOf } from './vendor-tax'
import { whtPreviewOf } from './wht-preview'

// A bill as its page shows it (Finance slice 8 plan §4 `bill`, §7). One read of the bill, its
// lines and what they take, its PO's other bills (the match), its file, its entries and its
// history. Due words with Lagos today; the WHT preview at today's rules (shown, never stored);
// the waiting request's step, or on a draft the request that came back; an approved bill's void
// waiting for approval, and who asked for a void that was approved. A void bill took nothing
// (its takes are released), so it has no match and no WHT preview.

type Ctx = Pick<ServiceContext, 'organizationId' | 'member'> &
  Partial<Pick<ServiceContext, 'features'>>

type Head = {
  id: string
  number: string
  entity_id: string
  company_name: string
  vendor_id: string
  vendor_name: string
  purchase_order_id: string | null
  po_reference: string | null
  po_vat_rate: string | null
  invoice_number: string
  invoice_date: string
  bill_date: string
  due_date: string
  subtotal: string
  vat_amount: string
  rounding_amount: string
  total: string
  invoice_total: string
  vat_rate: string | null
  vat_source: string | null
  vat_verified: boolean | null
  vat_on_costs: Bill['vatOnCosts']
  note: string | null
  status: Bill['status']
  version: number
  approval_request_id: string | null
  voided_at: string | null
  voided_by: string | null
  void_reason: string | null
  created_by: string
  file_id: string | null
  file_name: string | null
  file_type: string | null
  file_size: number | null
}

async function head(tx: DbOrTx, ctx: Ctx, id: string): Promise<Head | null> {
  const result = await tx.execute<Head>(sql`
    select b.id, b.number, b.entity_id, e.name as company_name, b.vendor_id,
      c.name as vendor_name, b.purchase_order_id, o.reference as po_reference,
      o.vat_rate::text as po_vat_rate, b.invoice_number, b.invoice_date::text,
      b.bill_date::text, b.due_date::text, b.subtotal::text, b.vat_amount::text,
      b.rounding_amount::text, b.total::text, b.invoice_total::text, b.vat_rate::text,
      r.source as vat_source, (r.verified_at is not null) as vat_verified,
      b.vat_on_costs::text as vat_on_costs, b.note, b.status::text as status, b.version,
      b.approval_request_id, b.voided_at, vu.name as voided_by, b.void_reason,
      cu.name as created_by, f.id as file_id, f.original_name as file_name,
      f.content_type as file_type, f.size_bytes as file_size
    from vendor_bills b
    join entities e on e.organization_id = b.organization_id and e.id = b.entity_id
    join contacts c on c.organization_id = b.organization_id and c.id = b.vendor_id
    join users cu on cu.id = b.created_by_user_id
    left join users vu on vu.id = b.voided_by_user_id
    left join purchase_orders o on o.organization_id = b.organization_id
      and o.id = b.purchase_order_id
    left join statutory_rules r on r.id = b.vat_rule_id
    left join files f on f.organization_id = b.organization_id and f.id = b.invoice_file_id
    where b.organization_id = ${ctx.organizationId} and b.id = ${id}
      and ${inCompanies(ctx.member, sql`b.entity_id`)}
  `)
  return result.rows[0] ?? null
}

type LineRow = {
  id: string
  position: number
  kind: BillLine['kind']
  description: string
  unit: string | null
  quantity: string | null
  rate: string | null
  po_rate: string | null
  purchase_order_line_id: string | null
  project_id: string | null
  project_name: string | null
  phase_id: string | null
  phase: NonNullable<BillLine['phase']>['phase'] | null
  cost_role: BillLine['costRole']
  account_id: string | null
  account_code: string | null
  account_name: string | null
  amount: string
  vat_amount: string
  no_vat_reason: string | null
  wht_category: BillLine['whtCategory']
  cleared_ngn: string | null
}

type TakeRow = {
  bill_line_id: string
  goods_receipt_line_id: string
  reference: string
  received_on: string
  quantity: string
  cleared_ngn: string | null
}

async function lines(tx: DbOrTx, org: string, billId: string) {
  const rows = await tx.execute<LineRow>(sql`
    select l.id, l.position, l.kind::text as kind, l.description, l.unit, l.quantity::text,
      l.rate::text, l.po_rate::text, l.purchase_order_line_id, l.project_id,
      p.name as project_name, l.phase_id, ph.phase::text as phase, l.cost_role::text as cost_role,
      l.account_id, a.code as account_code, a.name as account_name, l.amount::text,
      l.vat_amount::text, l.no_vat_reason, l.wht_category::text as wht_category,
      l.cleared_ngn::text
    from vendor_bill_lines l
    left join projects p on p.organization_id = l.organization_id and p.id = l.project_id
    left join project_phases ph on ph.organization_id = l.organization_id and ph.id = l.phase_id
    left join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where l.organization_id = ${org} and l.bill_id = ${billId}
    order by l.position
  `)
  const takes = await tx.execute<TakeRow>(sql`
    select t.bill_line_id, t.goods_receipt_line_id, g.reference, g.received_on::text,
      t.quantity::text, t.cleared_ngn::text
    from vendor_bill_receipt_lines t
    join goods_receipts g on g.organization_id = t.organization_id and g.id = t.goods_receipt_id
    where t.organization_id = ${org} and t.bill_id = ${billId}
    order by g.received_on, g.received_at, t.goods_receipt_line_id
  `)
  return { lines: rows.rows, takes: takes.rows }
}

const q3 = (v: string | Decimal) => new Decimal(v).toFixed(3)

function toLine(l: LineRow, takes: readonly TakeRow[]): BillLine {
  const differs =
    l.kind === 'po' && l.rate && l.po_rate && !new Decimal(l.rate).eq(l.po_rate)
      ? rateDiffersText(l.rate, l.po_rate, l.unit ?? '')
      : null
  return {
    id: l.id,
    position: l.position,
    kind: l.kind,
    description: l.description,
    unit: l.unit,
    quantity: l.quantity === null ? null : q3(l.quantity),
    rate: l.rate,
    poRate: l.po_rate,
    rateDiffers: differs,
    purchaseOrderLineId: l.purchase_order_line_id,
    project: l.project_id && l.project_name ? { id: l.project_id, name: l.project_name } : null,
    phase: l.phase_id && l.phase ? { id: l.phase_id, phase: l.phase } : null,
    costRole: l.cost_role,
    account:
      l.account_id && l.account_code && l.account_name
        ? { id: l.account_id, code: l.account_code, name: l.account_name }
        : null,
    amount: l.amount,
    vat: new Decimal(l.vat_amount).gt(0) ? 'standard' : 'none',
    vatAmount: l.vat_amount,
    noVatReason: l.no_vat_reason,
    whtCategory: l.wht_category,
    clearedNgn: l.cleared_ngn,
    takes: takes
      .filter((t) => t.bill_line_id === l.id)
      .map((t) => ({
        goodsReceiptLineId: t.goods_receipt_line_id,
        reference: t.reference,
        receivedOn: t.received_on,
        quantity: q3(t.quantity),
        clearedNgn: t.cleared_ngn,
      })),
  }
}

type PoLineRow = {
  id: string
  description: string
  unit: string
  ordered: string
  rate: string
}

/** The PO match (plan §4 `poMatch`): each PO line on the bill against what was received. */
async function matchOf(
  tx: DbOrTx,
  ctx: Ctx,
  h: Head,
  billLines: readonly BillLine[],
): Promise<PoMatch | null> {
  if (!h.purchase_order_id || !h.po_reference) return null
  const po = await poHead(tx, ctx, h.purchase_order_id)
  if (!po) return null
  const others: Delivery[] = await poDeliveries(tx, ctx.organizationId, po.id, {
    excludeBillId: h.id,
  })
  const poLines = await tx.execute<PoLineRow>(sql`
    select id, description, unit, quantity::text as ordered, rate::text
    from purchase_order_lines
    where organization_id = ${ctx.organizationId} and purchase_order_id = ${po.id}
    order by position
  `)
  const onBill = billLines.filter((l) => l.kind === 'po')
  const lines = poLines.rows.flatMap((pl) => {
    const mine = onBill.filter((l) => l.purchaseOrderLineId === pl.id)
    if (mine.length === 0) return []
    const own = others.filter((d) => d.purchaseOrderLineId === pl.id)
    const sum = (pick: (d: Delivery) => string) =>
      own.reduce((t, d) => t.plus(pick(d)), new Decimal(0))
    const thisBill = mine.reduce((t, l) => t.plus(l.quantity ?? 0), new Decimal(0))
    const billRate = mine[0]?.rate ?? pl.rate
    const available = sum((d) => d.available)
    const result: PoMatch['lines'][number]['result'] = thisBill.gt(available)
      ? 'over_unbilled'
      : mine.some((l) => l.rateDiffers)
        ? 'rate_differs'
        : 'matches'
    return [
      {
        purchaseOrderLineId: pl.id,
        description: pl.description,
        unit: pl.unit,
        ordered: q3(pl.ordered),
        received: q3(sum((d) => d.accepted)),
        billedBefore: q3(sum((d) => d.billed)),
        heldByOthers: q3(sum((d) => d.held)),
        thisBill: q3(thisBill),
        poRate: new Decimal(pl.rate).toFixed(2),
        billRate,
        deliveries: mine
          .flatMap((l) => l.takes)
          .slice(0, 50)
          .map((t) => ({ reference: t.reference, receivedOn: t.receivedOn, quantity: t.quantity })),
        result,
      },
    ]
  })
  return { purchaseOrder: { id: po.id, reference: po.reference }, lines }
}

/** Rule 7: the PO's VAT on this bill's PO quantities at the PO rate, when the bill's differs. */
function vatOnPoOf(h: Head, billLines: readonly BillLine[]): string | null {
  const onPo = billLines.filter((l) => l.kind === 'po')
  if (!h.po_vat_rate || onPo.length === 0) return null
  const poVat = onPo.reduce(
    (t, l) =>
      t.plus(billLineVat(billLineAmount(l.quantity ?? '0', l.poRate ?? '0'), h.po_vat_rate ?? '0')),
    new Decimal(0),
  )
  const billVat = onPo.reduce((t, l) => t.plus(l.vatAmount), new Decimal(0))
  return poVat.eq(billVat) ? null : toMoneyString(poVat)
}

type EntryRow = { event: string; id: string; number: number }

async function entries(tx: DbOrTx, org: string, billId: string) {
  const result = await tx.execute<EntryRow>(sql`
    select p.event::text as event, j.id, j.number
    from posting_links p
    join journal_entries j on j.organization_id = p.organization_id and j.id = p.entry_id
    where p.organization_id = ${org} and p.source_type::text = 'vendor_bill'
      and p.source_id = ${billId} and p.outcome::text = 'posted'
  `)
  const of = (event: string) => {
    const e = result.rows.find((r) => r.event === event)
    return e ? { id: e.id, number: journalRef(Number(e.number)) } : null
  }
  return { entry: of('recorded'), voidEntry: of('voided') }
}

const HISTORY: Readonly<Record<string, BillEvent['kind']>> = {
  'finance.bill.created': 'created',
  'finance.bill.updated': 'updated',
  'finance.bill.requested': 'sent',
  'finance.bill.sent_back': 'sent_back',
  'finance.bill.approved': 'approved',
  'finance.bill.void_requested': 'void_asked',
  'finance.bill.void_ended': 'void_ended',
  'finance.bill.voided': 'voided',
  'finance.bill_payment.recorded': 'payment_recorded',
  // Decision 0084: recorded against the bill, the payment in the metadata.
  'finance.bill_payment.reversal_requested': 'payment_reversal_asked',
  'finance.bill_payment.reversed': 'payment_reversed',
  'finance.bill_payment.reversal_ended': 'payment_reversal_ended',
}

/** The kinds whose line carries how the request ended. */
const ENDED_KINDS = new Set<BillEvent['kind']>(['void_ended', 'payment_reversal_ended'])

const MONEY = /^\d{1,12}\.\d{2}$/

async function history(tx: DbOrTx, org: string, billId: string): Promise<BillEvent[]> {
  const actions = sql.join(
    Object.keys(HISTORY).map((a) => sql`${a}`),
    sql`, `,
  )
  const result = await tx.execute<{
    action: string
    by: string
    at: string | Date
    ended: string | null
    comment: string | null
    settled: string | null
  }>(sql`
    select action, actor_name as by, created_at as at, metadata->>'ended' as ended,
      metadata->>'comment' as comment, metadata->>'settled' as settled
    from audit_events
    where organization_id = ${org} and target_type = 'vendor_bill' and target_id = ${billId}
      and action in (${actions})
    order by created_at desc, id desc
    limit 50
  `)
  // The newest 50, read newest first and put back in time order.
  return result.rows.reverse().flatMap((r): BillEvent[] => {
    const kind = HISTORY[r.action]
    if (!kind) return []
    const at = new Date(r.at).toISOString()
    // Slice 9: the amount the payment settled, as its audit event recorded it (and its reversal's).
    const amount = r.settled && MONEY.test(r.settled) ? r.settled : null
    if (kind.startsWith('payment_') && !ENDED_KINDS.has(kind)) {
      return [{ kind, by: r.by, at, note: null, amount }]
    }
    if (!ENDED_KINDS.has(kind)) return [{ kind, by: r.by, at, note: null }]
    // How the request ended, and the rejection's comment (decisions 0082, 0084).
    const ended = (BILL_VOID_ENDINGS as readonly string[]).includes(r.ended ?? '')
      ? (r.ended as BillEvent['ended'])
      : null
    const more = kind === 'payment_reversal_ended' ? { amount } : {}
    return [{ kind, by: r.by, at, note: r.comment, ended, ...more }]
  })
}

/**
 * `bills.get` (and what every write returns): NOT_FOUND outside the organization or the caller's
 * companies, and for a member limited to projects.
 */
export async function readBill(
  tx: DbOrTx,
  ctx: Ctx,
  id: string,
  today: string = lagosTodayIso(),
): Promise<Bill> {
  const h = await head(tx, ctx, id)
  if (!h) throw notFound()
  const org = ctx.organizationId
  const vendorTax = await vendorTaxSummaryOf(tx, org, h.vendor_id)
  if (!vendorTax) throw notFound()
  const read = await lines(tx, org, h.id)
  const billLines = read.lines.map((l) => toLine(l, read.takes))
  const voided = h.status === 'void'
  const match = voided ? null : await matchOf(tx, ctx, h, billLines)
  const { entry, voidEntry } = await entries(tx, org, h.id)
  const paid = await paidOn(tx, org, h.id)
  const outstanding = toMoneyString(Decimal.max(new Decimal(h.total).minus(paid), 0))
  const payBill = {
    id: h.id,
    number: h.number,
    entityId: h.entity_id,
    companyName: h.company_name,
    vendorId: h.vendor_id,
    vendorName: h.vendor_name,
    status: h.status,
    version: h.version,
    total: h.total,
    billDate: h.bill_date,
    paid,
  }
  const whtPreview = voided ? null : await whtPreviewOf(tx, org, payBill, today)
  const waitingFor =
    h.status === 'waiting' && h.approval_request_id
      ? ((await waitingSteps(tx, org, [h.approval_request_id])).get(h.approval_request_id) ?? null)
      : null
  const voidRequest = await voidRequestOf(tx, org, h.id, h.status)
  const perms = ctx.member.permissions
  const draft = h.status === 'draft'
  const payable = h.status === 'approved' || h.status === 'part_paid'
  return {
    id: h.id,
    number: h.number,
    entityId: h.entity_id,
    companyName: h.company_name,
    vendor: { id: h.vendor_id, name: h.vendor_name },
    invoiceNumber: h.invoice_number,
    invoiceDate: h.invoice_date,
    billDate: h.bill_date,
    dueDate: h.due_date,
    dueWords: billDueWords(h.due_date, today),
    overdue:
      (h.status === 'approved' || h.status === 'part_paid') && isBillOverdue(h.due_date, today),
    total: h.total,
    status: h.status,
    purchaseOrder: h.po_reference,
    waitingFor,
    version: h.version,
    note: h.note,
    lines: billLines,
    totals: {
      subtotal: h.subtotal,
      vat: h.vat_amount,
      rounding: h.rounding_amount,
      total: h.total,
      invoiceTotal: h.invoice_total,
    },
    vatRule:
      h.vat_rate && h.vat_source
        ? { rate: h.vat_rate, source: h.vat_source, verified: h.vat_verified === true }
        : null,
    vatOnCosts: h.vat_on_costs,
    match,
    vatOnPo: vatOnPoOf(h, billLines),
    whtPreview,
    vendorTax,
    invoiceFile:
      h.file_id && h.file_name && h.file_type
        ? {
            id: h.file_id,
            name: h.file_name,
            contentType: h.file_type,
            sizeBytes: Number(h.file_size ?? 0),
          }
        : null,
    entry,
    voidEntry,
    voided:
      h.voided_at && h.void_reason
        ? {
            by: h.voided_by ?? 'Someone',
            at: new Date(h.voided_at).toISOString(),
            reason: h.void_reason,
            askedBy: voidRequest.askedBy,
          }
        : null,
    createdBy: h.created_by,
    history: await history(tx, org, h.id),
    waiting:
      h.status === 'waiting' && h.approval_request_id ? { requestId: h.approval_request_id } : null,
    voidWaiting: voidRequest.waiting,
    voidEnded: voidRequest.ended,
    cameBack: draft && h.approval_request_id ? await cameBackOf(tx, org, h.id) : null,
    paid: toMoneyString(paid),
    outstanding,
    payments: await withTaxFacts(tx, org, await billPaymentsOf(tx, org, h.id), {
      taxes: ctx.features?.has('finance.tax') ?? false,
    }),
    can: {
      pay: payable && voidRequest.waiting === null && hasPermission(perms, 'finance', 'create'),
      // Decision 0084: each live payment with no reversal waiting offers it (the payment's own
      // `reversal` says which); approval decides.
      reversePayment:
        (h.status === 'part_paid' || h.status === 'paid') &&
        hasPermission(perms, 'finance', 'edit'),
      edit: draft && hasPermission(perms, 'finance', 'create'),
      send: draft && h.file_id !== null && hasPermission(perms, 'finance', 'create'),
      void:
        ['draft', 'waiting', 'approved'].includes(h.status) &&
        voidRequest.waiting === null &&
        hasPermission(perms, 'finance', 'edit'),
    },
  }
}
