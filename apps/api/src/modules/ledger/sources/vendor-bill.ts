import {
  billEntryDescription,
  billVoidEntryDescription,
  Decimal,
  lagosTodayIso,
  OLD_BOOKS_MEMO,
  type PostingRole,
  rateDiffersText,
  toMoneyString,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { assertBalanced, type DraftLine, type LineDims, line, mirror, present } from '../lines'
import { entryLines, readLink } from '../links'
import type { Built, LedgerKey, LedgerSourceDef } from './types'

// A vendor bill (Finance slice 8 plan §5 "The source"; decisions 0062, 0079 and 0080), NGN only.
// `recorded` posts on the last approval, in the approving transaction, dated the bill date, every
// line naming the vendor:
//   * a PO line: Dr 2120 [vendor, project] what it clears of goods received (each take's
//     `cleared_ngn`, set just before), and the rest of its amount to 1420 [project, phase]: a debit
//     when the vendor charged more than the goods were received at, a credit when less;
//   * a project-cost line: Dr its cost role [project, phase]; an account line: Dr the account
//     [project when given]; an old-books line: Dr accrued expenses (2110), "Unpaid at the start";
//   * each line's VAT: with *Add to the cost* to the line's own cost (a PO line's to 1420), with
//     *Claim back* to input VAT (1320). The treatment is the one copied onto the bill (Q7);
//   * the rounding (the typed invoice total less the lines, under ₦1.00) to the rounding role;
//   * Cr 2100 trade payables the bill's total.
// Debits equal credits exactly (the total is the sum), so there is no rounding of its own.
// `voided` mirrors the recorded entry line for line, dated the Lagos day of the void (since
// decision 0082 the day its void request is approved), naming that request.

type Head = {
  id: string
  number: string
  vendor_id: string
  vendor_name: string
  invoice_number: string
  bill_date: string
  total: string
  rounding_amount: string
  vat_on_costs: 'add_to_cost' | 'claim_back' | null
  approval_request_id: string | null
  voided_at: string | Date | null
  void_reason: string | null
}

type BillLineRow = {
  kind: 'po' | 'project' | 'account' | 'old_books'
  project_id: string | null
  phase_id: string | null
  cost_role: PostingRole | null
  account_id: string | null
  unit: string | null
  rate: string | null
  po_rate: string | null
  amount: string
  vat_amount: string
  cleared_ngn: string | null
}

async function head(tx: DbOrTx, organizationId: string, id: string): Promise<Head> {
  const result = await tx.execute<Head>(sql`
    select b.id, b.number, b.vendor_id, c.name as vendor_name, b.invoice_number,
      b.bill_date::text, b.total::text, b.rounding_amount::text,
      b.vat_on_costs::text as vat_on_costs, b.approval_request_id, b.voided_at, b.void_reason
    from vendor_bills b
    join contacts c on c.organization_id = b.organization_id and c.id = b.vendor_id
    where b.organization_id = ${organizationId} and b.id = ${id}
  `)
  const h = result.rows[0]
  if (!h) throw new Error('ledger: no such bill')
  return h
}

/**
 * The void's approval request (decision 0082): pending while its last approval runs, approved
 * after. Null for a void before 0082, or one asked for before approval (which posts nothing).
 */
// The ledger reads the bill's request by its words, not its constants: the module boundary keeps
// ledger from importing bills. Keep in step with BILL_VOID_ACTION and BILL_TARGET in
// modules/finance/bills/approvals-keys.ts.
async function voidRequestOf(tx: DbOrTx, organizationId: string, id: string) {
  const result = await tx.execute<{ id: string }>(sql`
    select id from approval_requests
    where organization_id = ${organizationId} and action_key = 'finance.bill.void'
      and subject_type = 'vendor_bill' and subject_id = ${id}
      and status::text in ('pending', 'approved')
    order by created_at desc, id desc
    limit 1
  `)
  return result.rows[0]?.id ?? null
}

async function billLines(tx: DbOrTx, organizationId: string, id: string) {
  const result = await tx.execute<BillLineRow>(sql`
    select kind::text as kind, project_id, phase_id, cost_role::text as cost_role, account_id,
      unit, rate::text, po_rate::text, amount::text, vat_amount::text, cleared_ngn::text
    from vendor_bill_lines
    where organization_id = ${organizationId} and bill_id = ${id}
    order by position
  `)
  return result.rows
}

type Target = DraftLine['target']

/** Where a line's cost posts, and with which dimensions (its VAT follows it on Add to the cost). */
function costOf(l: BillLineRow, vendor: string): { target: Target; dims: LineDims } {
  switch (l.kind) {
    case 'po':
      return {
        target: { role: 'wip_construction' },
        dims: { projectId: l.project_id, phaseId: l.phase_id, contactId: vendor },
      }
    case 'project':
      if (!l.cost_role) throw new Error('ledger: a project-cost bill line has no cost role')
      return {
        target: { role: l.cost_role },
        dims: { projectId: l.project_id, phaseId: l.phase_id, contactId: vendor },
      }
    case 'account':
      if (!l.account_id) throw new Error('ledger: an account bill line has no account')
      return {
        target: { accountId: l.account_id },
        dims: { projectId: l.project_id, contactId: vendor },
      }
    case 'old_books':
      return { target: { role: 'accrued_expenses' }, dims: { contactId: vendor } }
  }
}

const memoOf = (l: DraftLine | null, memo: string | null): DraftLine | null =>
  l && memo ? { ...l, memo } : l

/** Pure: one bill line's debits (and a PO line's price difference either way). */
export function billLineEntries(
  l: BillLineRow,
  vendor: string,
  vatOnCosts: 'add_to_cost' | 'claim_back',
): (DraftLine | null)[] {
  const cost = costOf(l, vendor)
  const out: (DraftLine | null)[] = []
  if (l.kind === 'po') {
    if (l.cleared_ngn === null) throw new Error('ledger: a PO bill line has no cleared value')
    out.push(
      line({ role: 'grni' }, 'debit', 'NGN', l.cleared_ngn, null, {
        projectId: l.project_id,
        contactId: vendor,
      }),
    )
    const difference = new Decimal(l.amount).minus(l.cleared_ngn)
    const differs =
      l.rate && l.po_rate && !new Decimal(l.rate).eq(l.po_rate)
        ? rateDiffersText(l.rate, l.po_rate, l.unit ?? '')
        : 'Difference to goods received'
    const side = difference.isNeg() ? 'credit' : 'debit'
    const amount = toMoneyString(difference.abs())
    out.push(memoOf(line(cost.target, side, 'NGN', amount, null, cost.dims), differs))
  } else {
    const memo = l.kind === 'old_books' ? OLD_BOOKS_MEMO : null
    out.push(memoOf(line(cost.target, 'debit', 'NGN', l.amount, null, cost.dims), memo))
  }
  const vat =
    vatOnCosts === 'claim_back'
      ? { target: { role: 'input_vat' } as Target, dims: { contactId: vendor } }
      : cost
  out.push(line(vat.target, 'debit', 'NGN', l.vat_amount, null, vat.dims))
  return out
}

/** Pure: the recorded entry's lines from the bill and its lines, in line order. */
export function recordedLines(h: Head, lines: readonly BillLineRow[]): DraftLine[] {
  if (!h.vat_on_costs) throw new Error('ledger: an approved bill has no VAT treatment')
  const vendor = h.vendor_id
  const rounding = new Decimal(h.rounding_amount)
  const out = present([
    ...lines.flatMap((l) => billLineEntries(l, vendor, h.vat_on_costs ?? 'add_to_cost')),
    memoOf(
      line(
        { role: 'rounding' },
        rounding.isNeg() ? 'credit' : 'debit',
        'NGN',
        toMoneyString(rounding.abs()),
        null,
        { contactId: vendor },
      ),
      'Invoice rounding',
    ),
    line({ role: 'trade_payables' }, 'credit', 'NGN', h.total, null, { contactId: vendor }),
  ])
  assertBalanced(out)
  return out
}

async function build(tx: DbOrTx, organizationId: string, key: LedgerKey): Promise<Built> {
  const h = await head(tx, organizationId, key.id)
  if (key.event === 'recorded') {
    return {
      kind: 'entry',
      event: 'recorded',
      entryDate: h.bill_date,
      description: billEntryDescription(h.number, h.vendor_name, h.invoice_number),
      reversesEntryId: null,
      reason: null,
      approvalRequestId: h.approval_request_id,
      lines: recordedLines(h, await billLines(tx, organizationId, h.id)),
    }
  }
  if (key.event !== 'voided') throw new Error(`ledger: a bill doesn't post ${key.event}`)
  if (!h.voided_at) throw new Error('ledger: the bill is not void')
  const original = await readLink(tx, organizationId, 'vendor_bill', h.id, ['recorded'])
  if (original?.outcome !== 'posted' || !original.entryId) {
    throw new Error('ledger: a bill voided before approval posts nothing')
  }
  return {
    kind: 'entry',
    event: 'voided',
    entryDate: lagosTodayIso(new Date(h.voided_at)),
    description: billVoidEntryDescription(h.number, h.vendor_name, h.invoice_number),
    reversesEntryId: original.entryId,
    reason: h.void_reason,
    approvalRequestId: await voidRequestOf(tx, organizationId, h.id),
    lines: mirror(await entryLines(tx, organizationId, original.entryId)),
  }
}

export const vendorBillSource: LedgerSourceDef = { table: 'vendor_bills', build }
