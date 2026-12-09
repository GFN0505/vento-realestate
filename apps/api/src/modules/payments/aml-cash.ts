import { Decimal, type StatutoryCode } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { findRuleOn, type StatutoryRule } from '@/platform/statutory'

// The AML large-cash hold (spec *Large cash*, question 10; Sales plan question 6): cash at or
// above the statutory limit for the payer's kind, on the day it was received, in naira at the
// receipt's rate, is held for review. With no rule for the day, every cash receipt is held: the
// cautious act while the platform's data is missing. An unverified rule still applies.

export type PayerKind = 'individual' | 'company'

export function cashRuleCode(kind: PayerKind): StatutoryCode {
  return kind === 'company' ? 'aml.cash_limit_company' : 'aml.cash_limit_individual'
}

export function cashRuleOn(
  db: DbOrTx,
  kind: PayerKind,
  day: string,
): Promise<StatutoryRule | null> {
  return findRuleOn(db, cashRuleCode(kind), day)
}

export type CashHold = { held: boolean; rule: StatutoryRule | null }

/** Whether this receipt is held: only cash, at or above the limit (or no limit for the day). */
export async function cashHold(
  db: DbOrTx,
  receipt: { method: string; amountNgn: string; receivedOn: string; payer: PayerKind },
): Promise<CashHold> {
  if (receipt.method !== 'cash') return { held: false, rule: null }
  const rule = await cashRuleOn(db, receipt.payer, receipt.receivedOn)
  if (!rule) return { held: true, rule: null }
  return { held: new Decimal(receipt.amountNgn).gte(rule.value), rule }
}
