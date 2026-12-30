import { Decimal, dueOn, nextMonthStart, type StatutoryCode } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { findRuleOn, missingText } from './statutory'

// WHT due dates (Finance slice 10 plan §5 "Due dates"; decision 0085): day N of the month after
// the period, N read from `wht.remittance_day_federal` (the NRS) or `wht.remittance_day_state`
// (a state IRS) in force on that month's first day; never a constant. A missing rule is words on
// the period, never a refusal: paying the authority is still right. Here, beside the statutory
// rules it reads, so Finance's Taxes and the ledger's close checklist share it (decision 0056: the
// ledger reaches no other module).

export type WhtDue =
  | { dueOn: string; ruleId: string; verified: boolean; missing: null }
  | { dueOn: null; ruleId: null; verified: false; missing: string }

const CODE: Record<'nrs' | 'state', StatutoryCode> = {
  nrs: 'wht.remittance_day_federal',
  state: 'wht.remittance_day_state',
}

/** One rule read: the due date for the period starting `periodMonth`. */
export async function whtDueOn(
  tx: DbOrTx,
  authority: 'nrs' | 'state',
  periodMonth: string,
): Promise<WhtDue> {
  const on = nextMonthStart(periodMonth)
  const rule = await findRuleOn(tx, CODE[authority], on)
  const day = rule && rule.unit === 'day_of_month' ? new Decimal(rule.value) : null
  // 0115 checks a day_of_month is whole and 1–31; a rule of another unit is no due-date rule.
  if (!rule || day === null || !day.isInteger() || day.lt(1) || day.gt(31)) {
    return { dueOn: null, ruleId: null, verified: false, missing: missingText(CODE[authority], on) }
  }
  return {
    dueOn: dueOn(periodMonth, day.toNumber()),
    ruleId: rule.id,
    verified: rule.verifiedAt !== null,
    missing: null,
  }
}

/** A reader for one request: each authority and month is asked once. */
export function dueReader(tx: DbOrTx) {
  const seen = new Map<string, Promise<WhtDue>>()
  return (authority: 'nrs' | 'state', periodMonth: string): Promise<WhtDue> => {
    const key = `${authority}:${periodMonth}`
    let found = seen.get(key)
    if (!found) {
      found = whtDueOn(tx, authority, periodMonth)
      seen.set(key, found)
    }
    return found
  }
}
export type DueReader = ReturnType<typeof dueReader>

/**
 * Every distinct authority and month asked at once (each rule read in parallel), keyed
 * `authority:periodMonth`.
 */
export async function dueDates(
  due: DueReader,
  periods: readonly { authority: 'nrs' | 'state'; month: string }[],
): Promise<Map<string, WhtDue>> {
  const distinct = new Map(periods.map((p) => [`${p.authority}:${p.month}`, p]))
  const found = await Promise.all(
    [...distinct].map(async ([key, p]) => [key, await due(p.authority, p.month)] as const),
  )
  return new Map(found)
}
