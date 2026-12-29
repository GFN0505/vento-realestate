import {
  ACCOUNT_NOT_ALLOWED_MESSAGE,
  ACCRUED_NOT_MAPPED_MESSAGE,
  accountNeedsProjectMessage,
  BILL_ACCOUNT_SUBTYPES,
  type BillLineInput,
  billLineAmount,
  billLineVat,
  Decimal,
  LINE_AMOUNT_ZERO_MESSAGE,
  NO_VAT_REASON_NEEDED_MESSAGE,
  OLD_BOOKS_MEMO,
  overUnbilledMessage,
  PO_LINE_NOT_ON_PO_MESSAGE,
  type ProjectCostRole,
  projectOfCompanyMessage,
  takeFromDeliveries,
  VAT_NOT_REGISTERED_MESSAGE,
  type WhtCategory,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { badRequest, conflict } from '@/lib/errors'
import { asDeliveryLines, type Delivery, type PoHead } from './unbilled'

// A bill's lines checked and worked out (plan §2 rules 4–8, decision 0079), in the bill's
// transaction after the PO and its delivery lines are locked. Each refusal names the line
// (1-based) and the field its words sit under. 0108's guards check the same again.

export type LineTake = {
  goodsReceiptId: string
  goodsReceiptLineId: string
  purchaseOrderLineId: string
  quantity: string
}

export type ResolvedLine = {
  position: number
  kind: BillLineInput['kind']
  purchaseOrderLineId: string | null
  projectId: string | null
  phaseId: string | null
  costRole: ProjectCostRole | null
  accountId: string | null
  description: string
  unit: string | null
  quantity: string | null
  rate: string | null
  poRate: string | null
  amount: string
  vatAmount: string
  noVatReason: string | null
  whtCategory: WhtCategory
  takes: LineTake[]
}

export type LineWorld = {
  organizationId: string
  company: { id: string; name: string }
  vendor: { name: string; vatRegistered: boolean }
  po: PoHead | null
  deliveries: readonly Delivery[]
  /** The bill's VAT rate (the rule on the bill date) when the vendor is VAT registered. */
  vatRate: string | null
}

type PoLineRow = {
  id: string
  description: string
  unit: string
  rate: string
  project_id: string
  phase_id: string
}

type AccountRow = {
  id: string
  name: string
  code: string
  class: string
  subtype: string
  is_control: boolean
  needs_project: boolean
  usable: boolean
  /** Holds the `accumulated_depreciation` role (1690): a contra account bills never post to. */
  contra: boolean
}

const ALLOWED_SUBTYPES: readonly string[] = BILL_ACCOUNT_SUBTYPES

const list = (ids: readonly string[]) =>
  sql.join(
    ids.map((v) => sql`${v}::uuid`),
    sql`, `,
  )

async function poLines(tx: DbOrTx, w: LineWorld): Promise<Map<string, PoLineRow>> {
  if (!w.po) return new Map()
  const result = await tx.execute<PoLineRow>(sql`
    select l.id, l.description, l.unit, l.rate::text, l.project_id, l.phase_id
    from purchase_order_lines l
    where l.organization_id = ${w.organizationId} and l.purchase_order_id = ${w.po.id}
  `)
  return new Map(result.rows.map((r) => [r.id, r]))
}

/** The company's live projects among `ids`, each with its phase ids. */
async function projectsOf(tx: DbOrTx, w: LineWorld, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, Set<string>>()
  const result = await tx.execute<{ id: string; phases: string[] }>(sql`
    select p.id, coalesce(array_agg(ph.id) filter (where ph.id is not null), '{}')::text[] as phases
    from projects p
    left join project_phases ph on ph.organization_id = p.organization_id and ph.project_id = p.id
    where p.organization_id = ${w.organizationId} and p.entity_id = ${w.company.id}
      and p.archived_at is null and p.id in (${list(ids)})
    group by p.id
  `)
  return new Map(result.rows.map((r) => [r.id, new Set(r.phases)]))
}

/** The accounts among `ids` with whether a bill line can take them in the company. */
async function accountsOf(tx: DbOrTx, w: LineWorld, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, AccountRow>()
  const result = await tx.execute<AccountRow>(sql`
    select a.id, a.name, a.code, a.class::text as class, a.subtype::text as subtype, a.is_control,
      -- Property under development is always a project's cost, whatever the account requires.
      ('project'::ledger_dimension = any(a.required_dimensions)
        or a.subtype::text = 'property_under_development') as needs_project,
      (a.archived_at is null and c.account_id is not null and c.switched_off_at is null) as usable,
      exists (select 1 from ledger_posting_roles r where r.organization_id = a.organization_id
        and r.role::text = 'accumulated_depreciation' and r.account_id = a.id) as contra
    from ledger_accounts a
    left join ledger_account_companies c on c.organization_id = a.organization_id
      and c.entity_id = ${w.company.id} and c.account_id = a.id
    where a.organization_id = ${w.organizationId} and a.id in (${list(ids)})
  `)
  return new Map(result.rows.map((r) => [r.id, r]))
}

/** The account the organization's `accrued_expenses` role names, live and on in the company. */
async function accruedAccount(tx: DbOrTx, w: LineWorld): Promise<string | null> {
  const result = await tx.execute<{ id: string }>(sql`
    select a.id from ledger_posting_roles r
    join ledger_accounts a on a.organization_id = r.organization_id and a.id = r.account_id
    join ledger_account_companies c on c.organization_id = a.organization_id
      and c.entity_id = ${w.company.id} and c.account_id = a.id
    where r.organization_id = ${w.organizationId} and r.role::text = 'accrued_expenses'
      and a.archived_at is null and c.switched_off_at is null
  `)
  return result.rows[0]?.id ?? null
}

const allowed = (a: AccountRow) =>
  a.usable &&
  !a.is_control &&
  !a.contra &&
  (a.class === 'expense' || ALLOWED_SUBTYPES.includes(a.subtype))

/** Rule 7: VAT is the rule's rate or none; a registered vendor's None needs a reason. */
function vatOf(
  w: LineWorld,
  position: number,
  amount: string,
  line: { vat: 'standard' | 'none'; noVatReason?: string | undefined },
): { vatAmount: string; noVatReason: string | null } {
  if (line.vat === 'standard') {
    if (!w.vendor.vatRegistered || w.vatRate === null) {
      throw badRequest('no_vat_reason', VAT_NOT_REGISTERED_MESSAGE(w.vendor.name), {
        position,
        field: 'vat',
      })
    }
    return { vatAmount: billLineVat(amount, w.vatRate), noVatReason: null }
  }
  if (w.vendor.vatRegistered && !line.noVatReason) {
    throw badRequest('no_vat_reason', NO_VAT_REASON_NEEDED_MESSAGE, { position, field: 'reason' })
  }
  return { vatAmount: '0.00', noVatReason: line.noVatReason ?? null }
}

const money = (v: string) => new Decimal(v).toFixed(2)
const qty = (v: string) => new Decimal(v).toFixed(3)

/**
 * Checks every line in order and works out amounts, VAT and (for PO lines) what each takes from
 * which delivery, oldest first. Lines on the same PO line share what is available.
 */
export async function resolveLines(
  tx: DbOrTx,
  w: LineWorld,
  input: readonly BillLineInput[],
): Promise<ResolvedLine[]> {
  const projectIds = input.flatMap((l) =>
    (l.kind === 'project' || l.kind === 'account') && l.projectId ? [l.projectId] : [],
  )
  const accountIds = input.flatMap((l) => (l.kind === 'account' ? [l.accountId] : []))
  // One after another: a transaction is one connection.
  const byPoLine = await poLines(tx, w)
  const projects = await projectsOf(tx, w, [...new Set(projectIds)])
  const accounts = await accountsOf(tx, w, [...new Set(accountIds)])
  const accrued = input.some((l) => l.kind === 'old_books') ? await accruedAccount(tx, w) : null
  // What is still available on each delivery line, used up as PO lines take from it.
  const left = new Map(w.deliveries.map((d) => [d.id, d]))
  const availableNow = new Map(w.deliveries.map((d) => [d.id, d.available]))
  const out: ResolvedLine[] = []
  for (const [i, line] of input.entries()) {
    const position = i + 1
    const base = {
      position,
      kind: line.kind,
      purchaseOrderLineId: null,
      projectId: null,
      phaseId: null,
      costRole: null,
      accountId: null,
      unit: null,
      quantity: null,
      rate: null,
      poRate: null,
      whtCategory: line.whtCategory,
      takes: [],
    }
    switch (line.kind) {
      case 'po': {
        const pl = byPoLine.get(line.purchaseOrderLineId)
        if (!pl || !w.po) {
          throw badRequest('po_other_vendor', PO_LINE_NOT_ON_PO_MESSAGE, {
            position,
            field: 'line',
          })
        }
        const own = w.deliveries
          .filter((d) => d.purchaseOrderLineId === pl.id)
          .map((d) => ({ ...d, available: availableNow.get(d.id) ?? '0' }))
        const takes = takeFromDeliveries(line.quantity, asDeliveryLines(own))
        if (!takes) {
          const available = own.reduce((t, d) => t.plus(d.available), new Decimal(0)).toFixed(3)
          // The contract's data: the PO line and what is left on it, so the form marks the line.
          throw conflict('over_unbilled', overUnbilledMessage(available, pl.unit, w.po.reference), {
            position,
            field: 'quantity',
            poLineId: pl.id,
            left: available,
          })
        }
        for (const t of takes) {
          const was = availableNow.get(t.deliveryLineId) ?? '0'
          availableNow.set(t.deliveryLineId, new Decimal(was).minus(t.quantity).toFixed(3))
        }
        const amount = billLineAmount(line.quantity, line.rate)
        // Under half a kobo rounds to ₦0.00, and no line is for nothing (the table refuses it).
        if (new Decimal(amount).lte(0)) {
          throw badRequest('line_amount_zero', LINE_AMOUNT_ZERO_MESSAGE, {
            position,
            field: 'quantity',
          })
        }
        out.push({
          ...base,
          purchaseOrderLineId: pl.id,
          projectId: pl.project_id,
          phaseId: pl.phase_id,
          description: pl.description,
          unit: pl.unit,
          quantity: qty(line.quantity),
          rate: money(line.rate),
          poRate: money(pl.rate),
          amount,
          ...vatOf(w, position, amount, line),
          takes: takes.map((t) => {
            const d = left.get(t.deliveryLineId)
            if (!d) throw new Error('a take names a delivery the PO does not have')
            return {
              goodsReceiptId: d.receiptId,
              goodsReceiptLineId: d.id,
              purchaseOrderLineId: pl.id,
              quantity: t.quantity,
            }
          }),
        })
        break
      }
      case 'project': {
        const phases = projects.get(line.projectId)
        if (!phases) {
          throw badRequest('project_other_company', projectOfCompanyMessage(w.company.name), {
            position,
            field: 'project',
          })
        }
        if (!phases.has(line.phaseId)) {
          throw badRequest('project_other_company', projectOfCompanyMessage(w.company.name), {
            position,
            field: 'phase',
          })
        }
        const amount = money(line.amount)
        out.push({
          ...base,
          projectId: line.projectId,
          phaseId: line.phaseId,
          costRole: line.costRole,
          description: line.description,
          amount,
          ...vatOf(w, position, amount, line),
        })
        break
      }
      case 'account': {
        const a = accounts.get(line.accountId)
        if (!a || !allowed(a)) {
          throw conflict('account_not_allowed', ACCOUNT_NOT_ALLOWED_MESSAGE, {
            position,
            field: 'account',
          })
        }
        if (line.projectId && !projects.has(line.projectId)) {
          throw badRequest('project_other_company', projectOfCompanyMessage(w.company.name), {
            position,
            field: 'project',
          })
        }
        if (a.needs_project && !line.projectId) {
          throw badRequest('project_needed', accountNeedsProjectMessage(`${a.code} ${a.name}`), {
            position,
            field: 'project',
          })
        }
        const amount = money(line.amount)
        out.push({
          ...base,
          accountId: a.id,
          projectId: line.projectId ?? null,
          description: line.description,
          amount,
          ...vatOf(w, position, amount, line),
        })
        break
      }
      case 'old_books': {
        if (!accrued) {
          throw conflict('account_not_allowed', ACCRUED_NOT_MAPPED_MESSAGE, {
            position,
            field: 'account',
          })
        }
        out.push({
          ...base,
          accountId: accrued,
          description: line.description ?? OLD_BOOKS_MEMO,
          amount: money(line.amount),
          vatAmount: '0.00',
          noVatReason: null,
        })
        break
      }
    }
  }
  return out
}
