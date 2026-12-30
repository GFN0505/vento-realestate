import { STATUTORY_UNITS } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { check, date, numeric, pgEnum, pgTable, text, unique } from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'

// Statutory rules (decision 0005; platform configuration under decision 0015): tax rates and
// similar rules as dated, sourced rows, never code constants. Vento-wide, so no organization_id:
// customers read them, and only migrations change them until a Statutory rules screen ships.
// One code and jurisdiction never overlap in time, and a row's value never changes (0041).

export const statutoryUnit = pgEnum('statutory_unit', STATUTORY_UNITS)

export const statutoryRules = pgTable(
  'statutory_rules',
  {
    id: id(),
    /** e.g. `vat.standard_rate` (STATUTORY_CODES). */
    code: text().notNull(),
    jurisdiction: text().notNull().default('NG'),
    /** Widened from (9,4) in 0049 so a naira threshold fits (Sales slice 2 plan §3). */
    value: numeric({ precision: 18, scale: 4 }).notNull(),
    unit: statutoryUnit().notNull(),
    effectiveFrom: date({ mode: 'string' }).notNull(),
    /** Exclusive; null while in force. */
    effectiveTo: date({ mode: 'string' }),
    /** The act or circular and its section. */
    source: text().notNull(),
    /** Set once someone checked the value against the gazetted text. */
    verifiedAt: timestamptz(),
    verifiedBy: text(),
    ...timestamps,
  },
  (t) => [
    unique('statutory_rules_code_from_unique').on(t.code, t.jurisdiction, t.effectiveFrom),
    check('statutory_rules_code_format', sql`${t.code} ~ '^[a-z_]+(\\.[a-z_]+)+$'`),
    check('statutory_rules_jurisdiction_format', sql`${t.jurisdiction} ~ '^[A-Z]{2}$'`),
    check(
      'statutory_rules_effective_order',
      sql`${t.effectiveTo} is null or ${t.effectiveTo} > ${t.effectiveFrom}`,
    ),
    check('statutory_rules_source_length', sql`char_length(${t.source}) between 3 and 500`),
    check(
      'statutory_rules_verified_pair',
      sql`(${t.verifiedAt} is null) = (${t.verifiedBy} is null)`,
    ),
    // Finance slice 10 (0115): a day of the month is a whole day, 1 to 31.
    check(
      'statutory_rules_day_of_month',
      sql`${t.unit}::text <> 'day_of_month' or (${t.value} between 1 and 31 and ${t.value} = trunc(${t.value}))`,
    ),
  ],
)
