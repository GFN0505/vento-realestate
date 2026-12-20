import { getTableName, type SQL, sql } from 'drizzle-orm'
import { receiptAllocations } from '@/db/schema'

// Moved allocations (Sales slice 8, decision 0054): a reschedule that splits a part-paid row
// inserts a second allocation for the same money on the new part row, naming the one it replaces
// in `moved_from_allocation_id`. The single place that says "not moved away".
//
// Per-receipt reads use this (what a receipt paid, its *Applied to*, its total allocated), or
// they count the money twice. Per-row reads don't need it: a moved allocation sits on the part
// row and its source on the void row, so each row counts only its own.
// `src/test/allocation-readers.test.ts` fails for a per-receipt reader that doesn't use it.

/** The allocation (the alias `a`, on `receipt_allocations`) hasn't been moved to a part row. */
export function notMovedSql(a: SQL): SQL<boolean> {
  return sql<boolean>`not exists (select 1 from receipt_allocations m
    where m.organization_id = ${a}.organization_id and m.moved_from_allocation_id = ${a}.id)`
}

/**
 * `notMovedSql` for the query builder on `receiptAllocations` (qualified, so it holds in a
 * single-table select too).
 */
export function allocationNotMoved(): SQL<boolean> {
  return notMovedSql(sql.raw(`"${getTableName(receiptAllocations)}"`))
}
