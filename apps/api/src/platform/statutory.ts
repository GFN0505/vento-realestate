import { auditDateText, NIGERIA, type StatutoryCode, type StatutoryUnit } from '@vento/shared'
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
const MISSING: Record<StatutoryCode, (day: string) => string> = {
  'vat.standard_rate': (day) =>
    `Vento Real Estate has no VAT rate for ${auditDateText(day)} yet, so this can't be worked out. Contact Vento Real Estate support.`,
  'aml.source_of_funds_threshold': (day) =>
    `Vento Real Estate has no source-of-funds threshold for ${auditDateText(day)} yet, so source of funds is asked every time.`,
  'aml.cash_limit_individual': (day) =>
    `Vento Real Estate has no cash limit for ${auditDateText(day)} yet, so every cash receipt is held for review.`,
  'aml.cash_limit_company': (day) =>
    `Vento Real Estate has no cash limit for ${auditDateText(day)} yet, so every cash receipt is held for review.`,
}

const MISSING_REASON = {
  'vat.standard_rate': 'vat_rule_missing',
  'aml.source_of_funds_threshold': 'aml_rule_missing',
  'aml.cash_limit_individual': 'aml_rule_missing',
  'aml.cash_limit_company': 'aml_rule_missing',
} as const satisfies Record<StatutoryCode, string>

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
  if (!row) throw conflict(MISSING_REASON[code], MISSING[code](onDate))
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
