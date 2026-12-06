import {
  type BoqItemRow,
  isAmountTooLarge,
  lineAmount,
  type PoDetail,
  type PoLineKind,
  type PoSuggestOutput,
  poTotals,
  type RegistrationSummary,
  type RequestRow,
} from '@vento/shared'
import { quantityText } from '@/features/projects/costs/boq-words'
import { cleanQuantity } from '@/features/projects/costs/item-values'
import { compareMoney } from '@/features/projects/costs/money-words'

/*
 * New purchase order / Edit PO (plan §9): the form as typed, checked with the shared schema
 * before sending. Fields that follow a default (the rate pre-fill, the vendor's payment terms,
 * the project's last site contact) hold null until someone types, so the default can still
 * arrive after the page opens without overwriting what was typed.
 */

export type PoVendor = {
  id: string
  name: string
  vatRegistered: boolean
  hasTin: boolean
  registration: RegistrationSummary | null
}

export type PoFormLine = {
  key: string
  requestLineId: string | null
  boqItemId: string | null
  materialId: string | null
  phaseId: string
  kind: PoLineKind
  description: string
  unit: string
  /** As typed: "2,000" or "12.5". */
  quantity: string
  /** MoneyInput's decimal string; null follows the pre-fill. */
  rate: string | null
  /** The BoQ item's rate, for "₦1,200 above BoQ". */
  boqRate: string | null
}

export type PoForm = {
  vendor: PoVendor | null
  deliverBy: string
  areaId: string | null
  /** null follows the project's last site contact. */
  siteContactName: string | null
  siteContactPhone: string | null
  /** null follows the vendor's default terms. */
  paymentTerms: string | null
  lines: PoFormLine[]
}

/** What fills the null fields: the server's suggestions and the vendor's terms. */
export type PoDefaults = {
  rates: readonly (PoSuggestOutput['lines'][number] | undefined)[]
  lastDeliverTo: PoSuggestOutput['lastDeliverTo']
  paymentTerms: string | null
}

export const NO_DEFAULTS: PoDefaults = { rates: [], lastDeliverTo: null, paymentTerms: null }

let next = 0
const lineKey = () => `line-${++next}`

/** A typed line in the phase the work is in. */
export function typedLine(phaseId: string): PoFormLine {
  return {
    key: lineKey(),
    requestLineId: null,
    boqItemId: null,
    materialId: null,
    phaseId,
    kind: 'goods',
    description: '',
    unit: '',
    quantity: '',
    rate: null,
    boqRate: null,
  }
}

/** A line from a BoQ item: its phase, words, unit and material are the item's. */
export function boqLine(
  item: BoqItemRow,
  quantity = '',
  requestLineId: string | null = null,
): PoFormLine {
  return {
    key: lineKey(),
    requestLineId,
    boqItemId: item.id,
    materialId: item.material?.id ?? null,
    phaseId: item.phaseId,
    kind: 'goods',
    description: item.description,
    unit: item.unit,
    quantity,
    rate: null,
    boqRate: item.rate,
  }
}

const typedQuantity = (q: string) => quantityText(q).replace(/,/g, '')

/**
 * The request's lines (or the picked ones) as PO lines: a BoQ line takes its item (read
 * beside the request), a typed line keeps its words in the phase the work is in.
 */
export function requestLines(
  request: RequestRow,
  picked: readonly string[] | null,
  items: ReadonlyMap<string, BoqItemRow>,
  phaseId: string,
): PoFormLine[] {
  return request.lines
    .filter((l) => (picked ? picked.includes(l.id) : l.onPo === null))
    .map((l) => {
      const item = l.boqItemId ? items.get(l.boqItemId) : undefined
      if (item) return boqLine(item, typedQuantity(l.quantity), l.id)
      return {
        ...typedLine(phaseId),
        requestLineId: l.id,
        description: l.description,
        unit: l.unit,
        quantity: typedQuantity(l.quantity),
      }
    })
}

/** A draft back in the form (Edit): every value as saved, so nothing follows a default. */
export function poForm(po: PoDetail, vendor: PoVendor): PoForm {
  return {
    vendor,
    deliverBy: po.deliverBy,
    areaId: po.deliverTo.area?.id ?? null,
    siteContactName: po.deliverTo.siteContactName ?? '',
    siteContactPhone: po.deliverTo.siteContactPhone ?? '',
    paymentTerms: po.paymentTerms ?? '',
    lines: po.lines.map((l) => ({
      key: lineKey(),
      requestLineId: l.requestLineId,
      boqItemId: l.boqItemId,
      materialId: l.material?.id ?? null,
      phaseId: l.phase.id,
      kind: l.kind,
      description: l.description,
      unit: l.unit,
      quantity: typedQuantity(l.quantity),
      rate: l.rate.replace(/\.00$/, ''),
      boqRate: l.boqRate,
    })),
  }
}

/** A line's priced thing: its BoQ item, else its material; null for a typed line. */
const priceKey = (l: Pick<PoFormLine, 'boqItemId' | 'materialId'>) =>
  l.boqItemId ? `boq:${l.boqItemId}` : l.materialId ? `material:${l.materialId}` : null

/** What a suggestion asks for: each BoQ item or material once, in the lines' order. */
export function suggestLines(lines: readonly PoFormLine[]) {
  const asked: ({ boqItemId: string } | { materialId: string })[] = []
  const seen = new Set<string>()
  for (const l of lines) {
    const key = priceKey(l)
    if (!key || seen.has(key)) continue
    seen.add(key)
    asked.push(l.boqItemId ? { boqItemId: l.boqItemId } : { materialId: l.materialId ?? '' })
  }
  return asked
}

/**
 * Each line's pre-fill, matched by its BoQ item or material (never by position, so removing a
 * line can't hand its rate to another). `answer` is the suggestion for exactly `asked`; pass
 * null while it's being fetched, so a stale answer never prices a line.
 */
export function ratesFor(
  lines: readonly PoFormLine[],
  asked: ReturnType<typeof suggestLines>,
  answer: PoSuggestOutput['lines'] | null,
): PoDefaults['rates'] {
  const byKey = new Map<string, PoSuggestOutput['lines'][number]>()
  if (answer) {
    asked.forEach((a, i) => {
      const key = 'boqItemId' in a ? `boq:${a.boqItemId}` : `material:${a.materialId}`
      byKey.set(key, answer[i] ?? null)
    })
  }
  return lines.map((l) => {
    const key = priceKey(l)
    return (key && byKey.get(key)) || undefined
  })
}

/** The rate in force on a line: typed, else the pre-fill, else blank. */
export function lineRate(line: PoFormLine, i: number, d: PoDefaults): string {
  return line.rate ?? d.rates[i]?.rate.replace(/\.00$/, '') ?? ''
}

const QUANTITY = /^\d{1,11}(\.\d{1,3})?$/
const MONEY = /^\d{1,12}(\.\d{1,2})?$/

/** A line's amount, or null until its quantity and rate read as numbers. */
export function lineAmountOf(quantity: string, rate: string): string | null {
  const q = cleanQuantity(quantity)
  if (!QUANTITY.test(q) || !MONEY.test(rate) || isAmountTooLarge(q, rate)) return null
  return lineAmount(q, rate)
}

/** "₦1,200 above BoQ" when the rate is over the item's BoQ rate. */
export function aboveBoqBy(rate: string, boqRate: string | null): string | null {
  if (!boqRate || !MONEY.test(rate) || compareMoney(rate, boqRate) <= 0) return null
  const cents = (s: string) => {
    const [w = '0', f = ''] = s.split('.')
    return BigInt(`${w}${`${f}00`.slice(0, 2)}`)
  }
  const over = cents(rate) - cents(boqRate)
  return `${over / BigInt(100)}.${(over % BigInt(100)).toString().padStart(2, '0')}`
}

/**
 * Subtotal, VAT and total of the lines that read as numbers. `vatRate` is the rule's rate when
 * it's known (a saved draft); a VAT-registered vendor without one adds VAT on save.
 */
export function formTotals(
  f: PoForm,
  d: PoDefaults,
  vatRate: string | null,
): { subtotal: string; vatAmount: string | null; total: string; complete: boolean } {
  const priced = f.lines.map((l, i) => {
    const rate = lineRate(l, i, d)
    return lineAmountOf(l.quantity, rate) === null
      ? null
      : { quantity: cleanQuantity(l.quantity), rate }
  })
  const ready = priced.filter((p): p is { quantity: string; rate: string } => p !== null)
  // A typed line nobody has started yet doesn't hold the totals (or who approves them) back.
  const started = f.lines.filter((l, i) => !blankLine(l, d.rates[i] !== undefined)).length
  const vat = f.vendor?.vatRegistered ? vatRate : null
  const t = poTotals(ready, vat)
  return {
    subtotal: t.subtotal,
    vatAmount: vat === null ? null : t.vatAmount,
    total: t.total,
    complete: ready.length > 0 && ready.length === started,
  }
}

/** Has anything changed from where the form started? */
export function sameForm(a: PoForm, b: PoForm): boolean {
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b))
}

const strip = (f: PoForm) => ({ ...f, lines: f.lines.map(({ key: _, ...l }) => l) })

/** A typed line with nothing in it yet. */
export function blankLine(l: PoFormLine, priced: boolean): boolean {
  return (
    l.boqItemId === null &&
    !priced &&
    l.description.trim() === '' &&
    l.quantity.trim() === '' &&
    (l.rate ?? '') === ''
  )
}
