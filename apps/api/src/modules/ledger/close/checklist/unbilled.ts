import {
  CLOSE_CHECK_TITLES,
  Decimal,
  daysBetween,
  GOODS_UNBILLED_DAYS,
  goodsUnbilledRow,
  goodsUnbilledText,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { uuidArray } from '../../openings/sql'
import { goodsOnce, onGrniAt } from './held'
import type { CheckResult, CheckScope, CloseCheckDef } from './registry'
import { roleAccounts } from './sums'

// Goods received over 60 days ago with no bill (Finance slice 8 plan §5 "Close checklist", spec
// item 5): each delivery still on 2120 as at the span's last day, received 60 days or more before
// it, with value no approved bill clears by then. Largest first. A delivery a bill waiting for
// approval takes says so ("on BILL-0004, waiting for approval"). 60 days is a product rule
// (GOODS_UNBILLED_DAYS), not a statutory one.

const MAX_ROWS = 5

/** Each delivery's waiting bill, if one takes it. */
async function waitingBills(tx: DbOrTx, scope: CheckScope, receiptIds: readonly string[]) {
  if (receiptIds.length === 0) return new Map<string, string>()
  const result = await tx.execute<{ receipt_id: string; number: string }>(sql`
    select t.goods_receipt_id as receipt_id, min(b.number) as number
    from vendor_bill_receipt_lines t
    join vendor_bills b on b.organization_id = t.organization_id and b.id = t.bill_id
    where t.organization_id = ${scope.organizationId} and t.entity_id = ${scope.entityId}
      and b.status = 'waiting' and t.goods_receipt_id = any(${uuidArray([...receiptIds])})
    group by t.goods_receipt_id`)
  return new Map(result.rows.map((r) => [r.receipt_id, r.number]))
}

async function vendorNames(tx: DbOrTx, organizationId: string, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, string>()
  const result = await tx.execute<{ id: string; name: string }>(sql`
    select id, name from contacts
    where organization_id = ${organizationId} and id = any(${uuidArray([...new Set(ids)])})`)
  return new Map(result.rows.map((r) => [r.id, r.name]))
}

async function goodsUnbilled(tx: DbOrTx, scope: CheckScope): Promise<CheckResult> {
  const at = {
    organizationId: scope.organizationId,
    entityId: scope.entityId,
    asAt: scope.span.through,
  }
  const goods = await goodsOnce(tx, scope)
  const cleared = new Map<string, Decimal>()
  for (const b of goods.billed) {
    cleared.set(b.receiptId, (cleared.get(b.receiptId) ?? new Decimal(0)).plus(b.cleared))
  }
  const old = goods.deliveries
    .filter((d) => onGrniAt(d, at.asAt))
    .map((d) => ({
      d,
      days: daysBetween(d.receivedOn, at.asAt),
      left: new Decimal(d.value).minus(cleared.get(d.id) ?? 0),
    }))
    .filter((x) => x.days >= GOODS_UNBILLED_DAYS && x.left.gt(0))
    .sort((a, b) => b.left.comparedTo(a.left) || (a.d.reference < b.d.reference ? -1 : 1))
  const shown = old.slice(0, MAX_ROWS)
  const waiting = await waitingBills(
    tx,
    scope,
    shown.map((x) => x.d.id),
  )
  const names = await vendorNames(
    tx,
    scope.organizationId,
    shown.map((x) => x.d.vendorId),
  )
  const total = old.reduce((t, x) => t.plus(x.left), new Decimal(0))
  const grni = (await roleAccounts(tx, scope.organizationId, ['grni'])).get('grni') ?? null
  return {
    state: old.length === 0 ? 'done' : 'open',
    title: CLOSE_CHECK_TITLES.goods_unbilled,
    detail: goodsUnbilledText(old.length, total.toFixed(2), GOODS_UNBILLED_DAYS),
    count: old.length,
    amount: total.toFixed(2),
    rows: shown.map((x) => ({
      label: goodsUnbilledRow(
        x.d.reference,
        names.get(x.d.vendorId) ?? 'Not named',
        x.days,
        waiting.get(x.d.id) ?? null,
      ),
      amount: x.left.toFixed(2),
      subscriptionId: null,
    })),
    more: Math.max(0, old.length - MAX_ROWS),
    // The bills list link arrives with the bills web (PR 4); until then, 2120's ledger.
    link: grni
      ? {
          kind: 'account_ledger',
          entityId: scope.entityId,
          accountId: grni.id,
          accountCode: grni.code,
          accountName: grni.name,
          from: scope.span.from,
          to: scope.span.through,
        }
      : null,
  }
}

export const GOODS_UNBILLED_CHECK: CloseCheckDef = {
  key: 'goods_unbilled',
  feature: 'finance.vendor_bills',
  run: goodsUnbilled,
}
