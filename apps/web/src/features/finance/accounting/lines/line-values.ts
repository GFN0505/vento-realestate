import {
  Decimal,
  type FxRateSource,
  type OpeningLine,
  type OpeningLineInput,
  openingLineInput,
  PROJECT_NEEDED_MESSAGE,
} from '@vento/shared'
import { problemsOf } from '@/features/sales/form-parts'
import type { LineAccount } from './line-accounts'

/* The line sheet's values as typed, checked by the shared schema (plan §4 `openingLineInput`). */

export type LineValues = {
  accountId: string
  side: 'debit' | 'credit'
  amount: string
  fx: { rate: string; source: FxRateSource | ''; date: string }
  projectId: string
  counterpartyEntityId: string
  memo: string
}

/** The fields in screen order, for focusing the first problem. */
export const LINE_FIELDS = [
  'accountId',
  'side',
  'amount',
  'fx.rate',
  'fx.source',
  'fx.date',
  'projectId',
  'counterpartyEntityId',
  'memo',
] as const

/** A new line: the rate dated the start (the policy for a balance at the start). */
export function blankLine(startOn: string | null, side: LineValues['side'] = 'debit'): LineValues {
  return {
    accountId: '',
    side,
    amount: '',
    fx: { rate: '', source: '', date: startOn ?? '' },
    projectId: '',
    counterpartyEntityId: '',
    memo: '',
  }
}

export function lineValues(l: OpeningLine): LineValues {
  return {
    accountId: l.accountId,
    side: l.side,
    amount: l.amount,
    fx: l.fx
      ? { rate: new Decimal(l.fx.rate).toString(), source: l.fx.source, date: l.fx.date }
      : { rate: '', source: '', date: '' },
    projectId: l.projectId ?? '',
    counterpartyEntityId: l.counterpartyEntityId ?? '',
    memo: l.memo ?? '',
  }
}

const same = (a: LineValues, b: LineValues) => JSON.stringify(a) === JSON.stringify(b)
export const lineTouched = (v: LineValues, start: LineValues) => !same(v, start)

/** What a foreign line posts in naira, rounded half up to the kobo, or null until both are read. */
export function ngnOf(amount: string, rate: string): string | null {
  if (!/^\d+(\.\d+)?$/.test(amount) || !/^\d+(\.\d+)?$/.test(rate)) return null
  return new Decimal(amount).times(rate).toDecimalPlaces(2).toFixed(2)
}

type Parsed =
  | { ok: true; input: OpeningLineInput }
  | { ok: false; problems: Record<string, string> }

export function parseLine(v: LineValues, account: LineAccount | undefined, id?: string): Parsed {
  const problems: Record<string, string> = {}
  if (!account) problems.accountId = 'Pick the account'
  if (account?.needsProject && !v.projectId) problems.projectId = PROJECT_NEEDED_MESSAGE
  const foreign = account?.currency != null
  const result = openingLineInput.safeParse({
    ...(id && { id }),
    accountId: v.accountId,
    side: v.side,
    amount: v.amount,
    ...(foreign && {
      fx: { rate: v.fx.rate, source: v.fx.source || undefined, date: v.fx.date },
    }),
    ...(v.projectId && { projectId: v.projectId }),
    ...(v.counterpartyEntityId && { counterpartyEntityId: v.counterpartyEntityId }),
    ...(v.memo.trim() && { memo: v.memo.trim() }),
  })
  if (!result.success) {
    for (const [k, message] of Object.entries(problemsOf(result.error))) {
      if (!problems[k]) problems[k] = EMPTY[k] && blank(v, k) ? EMPTY[k] : message
    }
  }
  if (Object.keys(problems).length > 0 || !result.success) return { ok: false, problems }
  return { ok: true, input: result.data }
}

/** The schema's own words, except where a field is simply empty. */
const EMPTY: Readonly<Record<string, string>> = {
  amount: 'Enter the amount',
  'fx.rate': 'Enter the rate, like 1960 or 1960.25',
  'fx.date': 'Enter the rate date',
}

function blank(v: LineValues, key: string): boolean {
  if (key === 'amount') return v.amount.trim() === ''
  if (key === 'fx.rate') return v.fx.rate.trim() === ''
  return key === 'fx.date' && v.fx.date === ''
}

/** The server's refusals said at their field (anything else goes above the button). */
export const REASON_FIELDS: Readonly<Record<string, (typeof LINE_FIELDS)[number]>> = {
  control_account: 'accountId',
  account_off: 'accountId',
  account_dimension: 'accountId',
  fx_needed: 'fx.rate',
  fx_after_start: 'fx.date',
  amount_zero: 'fx.rate',
  project_needed: 'projectId',
  project_other_company: 'projectId',
  counterparty_needed: 'counterpartyEntityId',
  counterparty_invalid: 'counterpartyEntityId',
  // The other company is only asked on 1710/2510, so a refusal about it sits under the account.
  counterparty_not_taken: 'accountId',
  // 1100 or 1150 with bank accounts under it: money moves on the bank account's own.
  bank_parent: 'accountId',
}
