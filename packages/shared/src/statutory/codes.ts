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
  // Finance slice 8 (plan §3, Q10, Q11): WHT by payment category and the payee's residency, the
  // no-TIN multiplier and the small-business monthly limit. Read for the bill's preview; slice 9
  // deducts with them.
  'wht.building_construction.resident',
  'wht.building_construction.non_resident',
  'wht.other_construction.resident',
  'wht.other_construction.non_resident',
  'wht.supply_goods.resident',
  'wht.supply_goods.non_resident',
  'wht.professional_services.resident',
  'wht.professional_services.non_resident',
  'wht.rent.resident',
  'wht.rent.non_resident',
  'wht.interest.resident',
  'wht.interest.non_resident',
  'wht.brokerage.resident',
  'wht.brokerage.non_resident',
  'wht.directors_fees.resident',
  'wht.directors_fees.non_resident',
  'wht.other_services.resident',
  'wht.other_services.non_resident',
  'wht.no_tin_multiplier',
  // The paying company's monthly limit per vendor (decision 0083: the small company that pays,
  // not the vendor), kept under its slice 8 code.
  'wht.small_business_monthly_limit',
  // Finance slice 9 (decision 0083): a vendor that declared itself a small company, with a tax ID,
  // multiplies its WHT by this (1, then 0 from the 2026 Regulations).
  'wht.small_supplier_multiplier',
  // Finance slice 10 (decision 0085): the day of the month after the deduction by which WHT is
  // remitted to the NRS, and to a state IRS (one NG-wide day until per-state rules, spec Q15).
  'wht.remittance_day_federal',
  'wht.remittance_day_state',
] as const
export type StatutoryCode = (typeof STATUTORY_CODES)[number]

/**
 * Each is a value of the `statutory_unit` enum. Append only (`multiplier`: Finance slice 8;
 * `day_of_month`, 1–31 and whole: Finance slice 10).
 */
export const STATUTORY_UNITS = ['percent', 'naira', 'multiplier', 'day_of_month'] as const
export type StatutoryUnit = (typeof STATUTORY_UNITS)[number]

/** ISO 3166-1 alpha-2: every rule so far is Nigeria's. */
export const NIGERIA = 'NG'
