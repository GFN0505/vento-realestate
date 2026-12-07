import {
  type CreatePriceListInput,
  createPriceListInput,
  type PriceChargeBasis,
  type PriceChargeDue,
  type PriceListDetail,
  type PriceOverview,
  priceChangePercent,
  type RoundTo,
  raiseBy,
} from '@vento/shared'
import { problemsOf } from '../form-parts'

/*
 * The price-list sheet's fields as typed, the Schedule next phase pre-fill (shared `raiseBy`,
 * Decimal half up) and the checks before saving (the shared schema).
 */

export type ChargeFields = {
  key: string
  name: string
  basis: PriceChargeBasis
  amount: string
  percent: string
  due: PriceChargeDue
}

export type UnitPriceFields = { key: string; unitId: string; price: string }

export type ListFields = {
  name: string
  effectiveFrom: string
  note: string
  /** By type id; '' leaves the type without a price. */
  prices: Record<string, string>
  unitPrices: UnitPriceFields[]
  charges: ChargeFields[]
}

let next = 0
export const fieldKey = () => `k${++next}`

export const blankCharge = (): ChargeFields => ({
  key: fieldKey(),
  name: '',
  basis: 'percent',
  amount: '',
  percent: '',
  due: 'with_deposit',
})

export const blankList = (): ListFields => ({
  name: '',
  effectiveFrom: '',
  note: '',
  prices: {},
  unitPrices: [],
  charges: [],
})

/** "85000000.00" → "85000000" for the money field (it keeps kobo when there are some). */
const moneyField = (amount: string) => amount.replace(/\.00$/, '')
const percentField = (percent: string) => percent.replace(/\.?0+$/, '')

export function fromDetail(d: PriceListDetail): ListFields {
  return {
    name: d.name,
    effectiveFrom: d.effectiveFrom,
    note: d.note ?? '',
    prices: Object.fromEntries(
      d.prices.map((p) => [p.type.id, p.price ? moneyField(p.price) : '']),
    ),
    unitPrices: d.unitPrices.map((u) => ({
      key: fieldKey(),
      unitId: u.unit.id,
      price: moneyField(u.price),
    })),
    charges: d.charges.map((c) => ({
      key: fieldKey(),
      name: c.name,
      basis: c.basis,
      amount: c.amount ? moneyField(c.amount) : '',
      percent: c.percent ? percentField(c.percent) : '',
      due: c.due,
    })),
  }
}

/** The list Schedule next phase starts from: the current one, else the latest approved. */
export function baseColumn(overview: PriceOverview): number {
  const current = overview.columns.findIndex((c) => c.phase === 'current')
  if (current >= 0) return current
  let latest = -1
  overview.columns.forEach((c, i) => {
    if (c.phase !== 'draft') latest = i
  })
  return latest
}

/** "Phase 2 prices" → "Phase 3 prices"; a name without a number starts blank. */
export function nextName(name: string): string {
  const match = /^(.*?)(\d+)(\D*)$/.exec(name)
  return match ? `${match[1]}${Number(match[2]) + 1}${match[3]}` : ''
}

/**
 * Schedule next phase: the base list's prices raised by `percent` and rounded to `roundTo`, its
 * per-unit prices the same way, and its charges as they were. 85,000,000 + 8% → 92,000,000.
 */
export function nextPhase(
  overview: PriceOverview,
  percent: string,
  roundTo: RoundTo | null,
): ListFields {
  const i = baseColumn(overview)
  const base = overview.columns[i]
  const raise = (p: string | null | undefined) =>
    p && percent ? moneyField(raiseBy(p, percent, roundTo)) : p ? moneyField(p) : ''
  return {
    name: base ? nextName(base.name) : '',
    effectiveFrom: '',
    note: '',
    prices: Object.fromEntries(overview.rows.map((r) => [r.type.id, raise(r.prices[i])])),
    unitPrices: overview.unitPrices
      .filter((u) => u.prices[i])
      .map((u) => ({ key: fieldKey(), unitId: u.unit.id, price: raise(u.prices[i]) })),
    charges: (base?.charges ?? []).map((c) => ({
      key: fieldKey(),
      name: c.name,
      basis: c.basis,
      amount: c.amount ? moneyField(c.amount) : '',
      percent: c.percent ? percentField(c.percent) : '',
      due: c.due,
    })),
  }
}

/** Raise by: a whole or decimal percentage, as typed ("8", "7.5"). */
export const isPercent = (v: string) => /^\d{1,3}(\.\d{1,2})?$/.test(v.trim())

type Body = Omit<CreatePriceListInput, 'projectId'>

export function listBody(f: ListFields): Body {
  return {
    name: f.name,
    effectiveFrom: f.effectiveFrom,
    note: f.note,
    prices: Object.entries(f.prices)
      .filter(([, p]) => p.trim() !== '')
      .map(([typeId, price]) => ({ typeId, price })),
    unitPrices: f.unitPrices
      .filter((u) => u.unitId && u.price.trim())
      .map(({ unitId, price }) => ({ unitId, price })),
    charges: f.charges.map((c) => ({
      name: c.name,
      basis: c.basis,
      due: c.due,
      ...(c.basis === 'fixed' ? { amount: c.amount } : { percent: c.percent }),
    })),
  }
}

export type ListProblems = Record<string, string>

/** Problems keyed by field id suffix: `name`, `price-<typeId>`, `unit-<key>`, `charge-<key>-name`… */
export function checkList(
  projectId: string,
  f: ListFields,
): { ok: true; body: Body } | { ok: false; problems: ListProblems } {
  const body = listBody(f)
  const parsed = createPriceListInput.safeParse({ projectId, ...body })
  if (parsed.success) return { ok: true, body }
  const problems: ListProblems = {}
  const typeIds = Object.entries(f.prices)
    .filter(([, p]) => p.trim() !== '')
    .map(([t]) => t)
  const units = f.unitPrices.filter((u) => u.unitId && u.price.trim())
  for (const [path, message] of Object.entries(problemsOf(parsed.error))) {
    const [list, index, field] = path.split('.')
    const i = Number(index)
    const key =
      list === 'prices'
        ? `price-${typeIds[i]}`
        : list === 'unitPrices'
          ? `unit-${units[i]?.key}`
          : list === 'charges'
            ? `charge-${f.charges[i]?.key}-${field ?? 'name'}`
            : (list ?? 'form')
    problems[key] ??= message
  }
  return { ok: false, problems }
}

/** "+8.2%" against the current price, "new" without one; null while the field is empty. */
export function changeFor(current: string | null | undefined, price: string): string | null {
  if (!price.trim() || !/^\d+(\.\d{1,2})?$/.test(price.trim())) return null
  return priceChangePercent(current ?? null, price.trim())
}

/** "4-bed terrace has no price. Its units can't be sold under this list." */
export const missingLine = (name: string) =>
  `${name} has no price. Its units can't be sold under this list.`
