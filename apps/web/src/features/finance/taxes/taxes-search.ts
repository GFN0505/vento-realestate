import { NIGERIAN_STATES, type NigerianState, type WhtPeriodKey } from '@vento/shared'
import { matching, oneOf, pageParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Finance → Taxes' address (Finance slice 10 plan §7): `/finance/taxes?month=2026-12`, the company
 * being the shell's `?entity`. A period is named by a token, `<company id>~nrs` or
 * `<company id>~Ogun`, so a link works under All companies too:
 * - `?payments=<period>&filter=left&page=2`: the payments behind a period, under its card;
 * - `?sheet=remit&period=<period>`: Record remittance (with no period: the first one to remit,
 *   as ⌘K's Record WHT remittance opens it);
 * - `?notes=<remittance id>`: a remittance's credit notes, under it;
 * - `?sheet=reverse&remittance=<id>`: Reverse remittance.
 * Hand-written and read in the page's own chunk, so this parser stays out of Home's first load.
 */

export type PaymentsFilter = 'left' | 'remitted'

export type TaxesSearch = {
  month?: string
  payments?: string
  /** All is the default and stays out of the address. */
  filter?: PaymentsFilter
  page?: number
  notes?: string
  sheet?: 'remit' | 'reverse'
  period?: string
  remittance?: string
}

/** The period a token names, without its month (that's the page's). */
export type PeriodRef = Omit<WhtPeriodKey, 'month'>

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const TOKEN = /^[0-9a-f-]{36}~[A-Za-z ]{2,20}$/i

export function periodToken(key: PeriodRef): string {
  return `${key.entityId}~${key.state ?? 'nrs'}`
}

export function parsePeriodToken(token: string | undefined): PeriodRef | null {
  if (!token) return null
  const [rawId, rest] = token.split('~')
  const entityId = uuidParam(rawId)
  if (!entityId || !rest) return null
  if (rest === 'nrs') return { entityId, authority: 'nrs', state: null }
  const state = (NIGERIAN_STATES as readonly string[]).includes(rest)
    ? (rest as NigerianState)
    : null
  return state ? { entityId, authority: 'state', state } : null
}

export const samePeriod = (a: PeriodRef, b: PeriodRef): boolean =>
  a.entityId === b.entityId && a.authority === b.authority && a.state === b.state

export function validateTaxesSearch(search: Record<string, unknown>): TaxesSearch {
  const token = (v: unknown) => matching(v, TOKEN)
  return {
    month: matching(search.month, MONTH),
    payments: token(search.payments),
    filter: oneOf(search.filter, ['left', 'remitted'] as const),
    page: pageParam(search.page),
    notes: uuidParam(search.notes),
    sheet: oneOf(search.sheet, ['remit', 'reverse'] as const),
    period: token(search.period),
    remittance: uuidParam(search.remittance),
  }
}

/** "2026-12" → "2027-01", "2026-12" → "2026-11" with -1. */
export function shiftMonth(month: string, by: number): string {
  const y = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7)) - 1 + by
  const year = y + Math.floor(m / 12)
  const mm = ((m % 12) + 12) % 12
  return `${year}-${String(mm + 1).padStart(2, '0')}`
}
