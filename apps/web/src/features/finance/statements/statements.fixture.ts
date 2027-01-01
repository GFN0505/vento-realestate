import type { BalanceCheck, StatementLineRow } from '@vento/shared'

/** A statement credit on Wema ··6789, the golden thread's account: edit what a test needs. */
export function lineRow(patch: Partial<StatementLineRow> = {}): StatementLineRow {
  return {
    id: '01900000-0000-7000-8000-000000000101',
    statementId: '01900000-0000-7000-8000-000000000100',
    lineOn: '2026-12-28',
    narration: 'TRF ADAEZE OKONK SUB-0142',
    reference: 'FT2612280041',
    direction: 'credit',
    amount: '2479167.00',
    currency: 'NGN',
    balance: '612500000.00',
    proposal: 'exact',
    proposalWords: 'SUB-0142 · Adaeze Okonkwo · next due ₦2,479,167.00',
    candidates: [],
    digest: 'd1',
    match: null,
    matchWords: null,
    matched: null,
    clearing: null,
    left: null,
    postedOn: null,
    movedWords: null,
    ...patch,
  }
}

/** Differs by ₦45,000.00: six credits to match, a charge to record, ₦50.00 dated after. */
export const differs: BalanceCheck = {
  state: 'differs',
  currency: 'NGN',
  statement: '612500000.00',
  ledger: '612454950.00',
  difference: '45000.00',
  moved: { count: 1, total: '50.00', on: '2027-01-01' },
  toMatch: { count: 6, total: '45000.00' },
  debitsOpen: { count: 1, total: '2350.00' },
}
