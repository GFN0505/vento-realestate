import type { DraftLine, JournalDraft } from '@vento/shared'
import { account, PARKVIEW, VICTORIA, WEMA } from '../../chart/chart.fixture'
import { type LineAccount, lineAccount } from '../../lines/line-accounts'

/* Aisha's prepaid insurance journal (plan §5 seed) and the accounts the sheet offers. */

export { PARKVIEW, VICTORIA }

export const PREPAYMENTS = lineAccount(
  account(10, { code: '1240', name: 'Prepayments', class: 'asset' }),
)
export const BANK = lineAccount(WEMA)
export const STERLING = lineAccount(
  account(12, { code: '1150-01', name: 'Zenith Bank ··4410', class: 'asset', currency: 'GBP' }),
)
export const SITE = lineAccount(
  account(13, {
    code: '1420',
    name: 'Property under development: construction',
    class: 'asset',
    requiredDimensions: ['project'],
  }),
)
export const DUE_FROM = lineAccount(
  account(14, {
    code: '1710',
    name: 'Due from related companies',
    class: 'asset',
    subtype: 'intercompany_receivable',
    requiredDimensions: ['counterparty_entity'],
  }),
)
export const PAYABLES = lineAccount(
  account(15, { code: '2100', name: 'Trade payables', class: 'liability', isControl: true }),
)

export const ACCOUNTS: LineAccount[] = [PREPAYMENTS, BANK, STERLING, SITE, DUE_FROM]

export const byId = (accounts: readonly LineAccount[] = [...ACCOUNTS, PAYABLES]) => {
  const map = new Map(accounts.map((a) => [a.id, a]))
  return (id: string) => map.get(id)
}

export const DRAFT_ID = '01900000-0000-7000-8000-0000000000d1'

export function draftLine(position: number, patch: Partial<DraftLine> = {}): DraftLine {
  return {
    id: `01900000-0000-7000-8000-0000000001${String(position).padStart(2, '0')}`,
    position,
    accountId: PREPAYMENTS.id,
    code: '1240',
    accountName: 'Prepayments',
    side: 'debit',
    currency: 'NGN',
    amount: '1250000.00',
    fx: null,
    ngn: '1250000.00',
    projectId: null,
    counterpartyEntityId: null,
    memo: null,
    control: false,
    requires: [],
    fixed: false,
    ...patch,
  }
}

export function draft(patch: Partial<JournalDraft> = {}): JournalDraft {
  return {
    id: DRAFT_ID,
    entityId: VICTORIA,
    companyName: 'Victoria Gardens Dev. Ltd',
    status: 'draft',
    version: 2,
    entryOn: '2026-12-12',
    description: 'Prepaid site insurance',
    reason: null,
    lines: [
      draftLine(1),
      draftLine(2, {
        accountId: BANK.id,
        code: '1100-01',
        accountName: 'Wema Bank ··6789',
        side: 'credit',
        requires: ['bank_account'],
      }),
    ],
    totals: { debits: '1250000.00', credits: '1250000.00', difference: '0.00' },
    balanced: true,
    problems: [],
    needsReason: false,
    createdBy: 'Aisha Bello',
    sentBy: null,
    sentAt: null,
    waiting: null,
    cameBack: null,
    entry: null,
    clears: null,
    ...patch,
  }
}
