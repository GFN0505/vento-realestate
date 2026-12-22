// Statutory rules are data (non-negotiable 11, decision 0005): dated, sourced and verified rows
// in the platform's `statutory_rules` table, never constants in code. These are only the codes
// the code asks for and the units a value is in.

/** Append only: a rule's code. */
export const STATUTORY_CODES = [
  'vat.standard_rate',
  'aml.source_of_funds_threshold',
  // Payments slice 2: cash at or above these (by the payer's kind) is held for AML review.
  'aml.cash_limit_individual',
  'aml.cash_limit_company',
] as const
export type StatutoryCode = (typeof STATUTORY_CODES)[number]

/** Each is a value of the `statutory_unit` enum. */
export const STATUTORY_UNITS = ['percent', 'naira'] as const
export type StatutoryUnit = (typeof STATUTORY_UNITS)[number]

/** ISO 3166-1 alpha-2: every rule so far is Nigeria's. */
export const NIGERIA = 'NG'
