import {
  auditDateText,
  isWhtCategory,
  monthLabel,
  NIGERIA,
  type StatutoryCode,
  type StatutoryUnit,
  whtRuleMissingMessage,
} from '@vento/shared'
import { and, asc, desc, eq, gt, isNull, lte, or } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { statutoryRules } from '@/db/schema'
import { conflict } from '@/lib/errors'

// Statutory rules (decision 0005, platform configuration under 0015): the one reader. Callers
// pass the day the rule must hold on (a PO's date in Lagos), never "now", so a document worked
// out yesterday reads yesterday's rule.

export type StatutoryRule = {
  id: string
  code: string
  jurisdiction: string
  /** numeric(18,4) as text, e.g. "7.5000" or "5000000.0000" (widened in 0049 for naira). */
  value: string
  unit: StatutoryUnit
  effectiveFrom: string
  effectiveTo: string | null
  source: string
  /** null until someone checked it against the gazetted text. */
  verifiedAt: Date | null
}

/** What the person sees when Vento Real Estate has no rule for the day: platform data is missing. */
const MISSING: Partial<Record<StatutoryCode, (day: string) => string>> = {
  'vat.standard_rate': (day) =>
    `Vento Real Estate has no VAT rate for ${auditDateText(day)} yet, so this can't be worked out. Contact Vento Real Estate support.`,
  'aml.source_of_funds_threshold': (day) =>
    `Vento Real Estate has no source-of-funds threshold for ${auditDateText(day)} yet, so source of funds is asked every time.`,
  'aml.cash_limit_individual': (day) =>
    `Vento Real Estate has no cash limit for ${auditDateText(day)} yet, so every cash receipt is held for review.`,
  'aml.cash_limit_company': (day) =>
    `Vento Real Estate has no cash limit for ${auditDateText(day)} yet, so every cash receipt is held for review.`,
  'wht.no_tin_multiplier': (day) =>
    `Vento Real Estate has no WHT rule for payees without a TIN on ${auditDateText(day)} yet. Ask Vento Real Estate support.`,
  // The paying small company's monthly limit per vendor (decision 0083).
  'wht.small_business_monthly_limit': (day) =>
    `Vento Real Estate has no small-company WHT limit for ${auditDateText(day)} yet. Ask Vento Real Estate support.`,
  'wht.small_supplier_multiplier': (day) =>
    `Vento Real Estate has no small-supplier WHT rule for ${auditDateText(day)} yet. Ask Vento Real Estate support.`,
  // Finance slice 10: read on the first day of the month after the period, so it names that month.
  'wht.remittance_day_federal': (day) =>
    `Vento Real Estate has no due-date rule for NRS WHT in ${monthLabel(day)}. Ask Vento Real Estate support.`,
  'wht.remittance_day_state': (day) =>
    `Vento Real Estate has no due-date rule for state WHT in ${monthLabel(day)}. Ask Vento Real Estate support.`,
}

/** The words for a missing rule: a WHT rate names its category ("No WHT rate for rent on …"). */
export function missingText(code: StatutoryCode, day: string): string {
  const own = MISSING[code]
  if (own) return own(day)
  const category = code.split('.')[1]
  if (code.startsWith('wht.') && isWhtCategory(category)) {
    return whtRuleMissingMessage(category, auditDateText(day))
  }
  return `Vento Real Estate has no rule for ${auditDateText(day)} yet. Contact Vento Real Estate support.`
}

const MISSING_REASON = {
  'vat.standard_rate': 'vat_rule_missing',
  'aml.source_of_funds_threshold': 'aml_rule_missing',
  'aml.cash_limit_individual': 'aml_rule_missing',
  'aml.cash_limit_company': 'aml_rule_missing',
} as const satisfies Partial<Record<StatutoryCode, string>>

/** Every WHT code is CONFLICT `wht_rule_missing` (Finance slice 8). */
const missingReason = (code: StatutoryCode) =>
  code in MISSING_REASON ? MISSING_REASON[code as keyof typeof MISSING_REASON] : 'wht_rule_missing'

/**
 * The rule for `code` in force on `onDate` ("YYYY-MM-DD"): effective from on or before it, and
 * not yet ended (the end date is exclusive). None is CONFLICT `vat_rule_missing` (for VAT): a
 * platform gap, never NOT_FOUND, which would read as the caller's record being missing.
 */
export async function ruleOn(
  db: DbOrTx,
  code: StatutoryCode,
  onDate: string,
  jurisdiction: string = NIGERIA,
): Promise<StatutoryRule> {
  const row = await findRuleOn(db, code, onDate, jurisdiction)
  if (!row) throw conflict(missingReason(code), missingText(code, onDate))
  return row
}

/** As `ruleOn`, but null when no rule covers the day: for previews that show the gap, not refuse. */
export async function findRuleOn(
  db: DbOrTx,
  code: StatutoryCode,
  onDate: string,
  jurisdiction: string = NIGERIA,
): Promise<StatutoryRule | null> {
  const [row] = await db
    .select({
      id: statutoryRules.id,
      code: statutoryRules.code,
      jurisdiction: statutoryRules.jurisdiction,
      value: statutoryRules.value,
      unit: statutoryRules.unit,
      effectiveFrom: statutoryRules.effectiveFrom,
      effectiveTo: statutoryRules.effectiveTo,
      source: statutoryRules.source,
      verifiedAt: statutoryRules.verifiedAt,
    })
    .from(statutoryRules)
    .where(
      and(
        eq(statutoryRules.code, code),
        eq(statutoryRules.jurisdiction, jurisdiction),
        lte(statutoryRules.effectiveFrom, onDate),
        or(isNull(statutoryRules.effectiveTo), gt(statutoryRules.effectiveTo, onDate)),
      ),
    )
    // The overlap guard keeps it to one; the order only makes the answer certain regardless.
    .orderBy(desc(statutoryRules.effectiveFrom))
    .limit(1)
  return row ?? null
}

/**
 * Every version of `code` that is still in force on or after `fromDate`, oldest first: for a
 * sheet that must know the rule on whichever day the person picks (Record receipt's cash limit).
 */
export async function rulesFrom(
  db: DbOrTx,
  code: StatutoryCode,
  fromDate: string,
  jurisdiction: string = NIGERIA,
): Promise<StatutoryRule[]> {
  return db
    .select({
      id: statutoryRules.id,
      code: statutoryRules.code,
      jurisdiction: statutoryRules.jurisdiction,
      value: statutoryRules.value,
      unit: statutoryRules.unit,
      effectiveFrom: statutoryRules.effectiveFrom,
      effectiveTo: statutoryRules.effectiveTo,
      source: statutoryRules.source,
      verifiedAt: statutoryRules.verifiedAt,
    })
    .from(statutoryRules)
    .where(
      and(
        eq(statutoryRules.code, code),
        eq(statutoryRules.jurisdiction, jurisdiction),
        or(isNull(statutoryRules.effectiveTo), gt(statutoryRules.effectiveTo, fromDate)),
      ),
    )
    .orderBy(asc(statutoryRules.effectiveFrom))
}
