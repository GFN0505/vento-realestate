import {
  buildSchedule,
  type ContractPriceLines,
  type Currency,
  contractPrice,
  Decimal,
  type DiscountReason,
  discountAmount,
  discountPercentOf,
  type FxRateSource,
  foreignAmount,
  type OfferedPlanTemplate,
  type ScheduleResult,
  type SubscriptionDraft,
  scheduleInput,
  withinDiscountLimit,
} from '@vento/shared'

/*
 * The New subscription flow's values and the sale they make (plan §2 *Price and currency*), worked
 * out with the same shared maths the server uses, so the digest it sends back matches. Pure: the
 * sheet holds the state, this says what it means.
 */

export const STEPS = ['unit', 'buyer', 'price', 'plan', 'review'] as const
export type Step = (typeof STEPS)[number]
export const STEP_LABELS: Record<Step, string> = {
  unit: 'Unit',
  buyer: 'Buyer',
  price: 'Price',
  plan: 'Plan',
  review: 'Review',
}

export type SaleValues = {
  discount: {
    on: boolean
    kind: 'percent' | 'amount'
    value: string
    reason: DiscountReason | ''
    note: string
  }
  currency: Currency
  fx: { rate: string; source: FxRateSource | ''; date: string }
  planId: string
  deposit: { by: 'percent' | 'amount'; value: string }
  months: string
  firstInstalmentOn: string
  emailLetter: boolean
  approvalReason: string
}

const plan = (d: SubscriptionDraft, id: string) => d.plans.find((p) => p.id === id) ?? null

/**
 * Where the flow starts: the plan asked for (an application's) or else the project's default, at
 * its minimum deposit, in the buyer's currency.
 */
export function startValues(d: SubscriptionDraft, planId?: string): SaleValues {
  const first = plan(d, planId ?? '') ?? plan(d, d.defaultPlanId ?? '') ?? d.plans[0] ?? null
  const currency = d.buyer?.defaultCurrency ?? 'NGN'
  return {
    discount: { on: false, kind: 'percent', value: '', reason: '', note: '' },
    currency,
    fx: fxStart(d, currency),
    planId: first?.id ?? '',
    deposit: { by: 'percent', value: first ? new Decimal(first.depositMinPercent).toString() : '' },
    months: first ? String(first.maxMonths) : '',
    firstInstalmentOn: '',
    emailLetter: Boolean(d.buyer?.emailMasked),
    approvalReason: '',
  }
}

/** The last rate the organization used in that currency, or a blank rate dated today. */
export function fxStart(d: SubscriptionDraft, currency: Currency): SaleValues['fx'] {
  const last = currency === 'NGN' ? undefined : d.lastRates[currency]
  if (!last) return { rate: '', source: '', date: d.today }
  return { rate: new Decimal(last.rate).toString(), source: last.source, date: last.date }
}

/** A plan picked: its minimum deposit and longest term, unless the person already chose. */
export function withPlan(v: SaleValues, t: OfferedPlanTemplate): SaleValues {
  return {
    ...v,
    planId: t.id,
    deposit: { by: 'percent', value: new Decimal(t.depositMinPercent).toString() },
    months: String(t.maxMonths),
  }
}

const MONEY = /^\d{1,12}(\.\d{1,2})?$/
const PERCENT = /^\d{1,3}(\.\d{1,2})?$/
const RATE = /^\d{1,12}(\.\d{1,6})?$/

export type Problems = Partial<
  Record<
    | 'discountValue'
    | 'discountReason'
    | 'discountNote'
    | 'fxRate'
    | 'fxSource'
    | 'fxDate'
    | 'plan'
    | 'deposit'
    | 'months'
    | 'firstInstalmentOn'
    | 'approvalReason'
    | 'unit'
    | 'buyer',
    string
  >
>

/** The discount in naira (whole naira from a %), or null while it isn't a valid figure yet. */
function discountNgn(d: SubscriptionDraft, v: SaleValues): string | null {
  if (!v.discount.on || !d.listPrice) return '0.00'
  const { kind, value } = v.discount
  if (!(kind === 'percent' ? PERCENT : MONEY).test(value) || new Decimal(value).lte(0)) return null
  if (kind === 'percent' && new Decimal(value).gt(100)) return null
  return discountAmount(d.listPrice, { kind, value })
}

export type Sale = {
  lines: ContractPriceLines | null
  rate: string | null
  contract: string | null
  template: OfferedPlanTemplate | null
  schedule: ScheduleResult | null
  /** Above the discount limit, or a rate beyond the tolerance: it goes for approval. */
  needsApproval: boolean
  /** "10% off the last rate", when the rate alone sends it. */
  fxOff: string | null
  discountPercent: string | null
}

/** "10.00" when the rate is more than the tolerance away from the last one used, else null. */
export function fxDeviation(d: SubscriptionDraft, currency: Currency, rate: string): string | null {
  const last = currency === 'NGN' ? undefined : d.lastRates[currency]
  if (!last || !RATE.test(rate) || new Decimal(rate).lte(0)) return null
  const off = new Decimal(rate).minus(last.rate).abs().div(last.rate).times(100)
  return off.gt(d.fxTolerancePercent) ? off.toDecimalPlaces(2).toFixed(2) : null
}

export function saleOf(d: SubscriptionDraft, v: SaleValues): Sale {
  const template = plan(d, v.planId)
  const discount = discountNgn(d, v)
  const foreign = v.currency !== 'NGN'
  const rate = foreign && RATE.test(v.fx.rate) && new Decimal(v.fx.rate).gt(0) ? v.fx.rate : null
  const empty: Sale = {
    lines: null,
    rate,
    contract: null,
    template,
    schedule: null,
    needsApproval: false,
    fxOff: null,
    discountPercent: null,
  }
  if (!d.listPrice || discount === null || new Decimal(discount).gte(d.listPrice)) return empty
  const discountPercent = discount === '0.00' ? null : discountPercentOf(d.listPrice, discount)
  const overLimit = !withinDiscountLimit(d.listPrice, discount, d.discountLimitPercent)
  const fxOff = foreign && rate ? fxDeviation(d, v.currency, rate) : null
  const base = { ...empty, discountPercent, needsApproval: overLimit || fxOff !== null, fxOff }
  if (!template) return base
  const lines = contractPrice({
    listPrice: d.listPrice,
    discountAmount: discount,
    planChangePercent: template.priceChangePercent,
  })
  if (foreign && !rate) return { ...base, lines }
  const inCurrency = (ngn: string) => (rate ? foreignAmount(ngn, rate) : ngn)
  const contract = inCurrency(lines.contractPriceNgn)
  const parsed = scheduleInput.safeParse({
    contractPrice: contract,
    currency: v.currency,
    ngnRate: rate,
    depositMinPercent: template.depositMinPercent,
    maxMonths: template.maxMonths,
    deposit:
      v.deposit.by === 'percent'
        ? { by: 'percent', percent: v.deposit.value || '0' }
        : { by: 'amount', amount: v.deposit.value || '0' },
    months: Number.parseInt(v.months || '0', 10),
    depositDueOn: d.offerValidUntil,
    ...(v.firstInstalmentOn && { firstInstalmentOn: v.firstInstalmentOn }),
    charges: d.charges.map((c) => ({ label: c.name, amount: inCurrency(c.amountNgn), due: c.due })),
  })
  const schedule = parsed.success
    ? buildSchedule(parsed.data)
    : {
        rows: [],
        totals: null,
        digest: '',
        errors: [{ field: 'deposit' as const, message: parsed.error.issues[0]?.message ?? '' }],
      }
  return { ...base, lines, contract, schedule }
}

/** What stops a step, field by field; empty when it can move on. */
export function stepProblems(
  step: Step,
  d: SubscriptionDraft,
  v: SaleValues,
  sale: Sale,
): Problems {
  const p: Problems = {}
  if (step === 'price') {
    if (v.discount.on) {
      const ngn = discountNgn(d, v)
      if (ngn === null)
        p.discountValue =
          v.discount.kind === 'percent'
            ? 'Enter a percentage above 0'
            : 'Enter the discount in naira'
      else if (d.listPrice && new Decimal(ngn).gte(d.listPrice))
        p.discountValue = "The discount can't be the whole list price or more."
      if (!v.discount.reason) p.discountReason = 'Choose a reason for the discount'
      if (v.discount.reason === 'other' && !v.discount.note.trim())
        p.discountNote = 'Add a note: what is the discount for?'
    }
    if (v.currency !== 'NGN') {
      if (!sale.rate) p.fxRate = 'Enter the FX rate and its source.'
      if (!v.fx.source) p.fxSource = 'Choose where the rate is from'
      if (!v.fx.date) p.fxDate = 'Enter the date of the rate'
      else if (v.fx.date > d.today) p.fxDate = "The rate's date can't be in the future."
    }
  }
  if (step === 'plan') {
    if (!sale.template) p.plan = 'Choose a plan'
    for (const e of sale.schedule?.errors ?? []) {
      const key = e.field === 'contractPrice' || e.field === 'charges' ? 'deposit' : e.field
      p[key] ??= e.message
    }
  }
  if (step === 'review' && sale.needsApproval && !v.approvalReason.trim())
    p.approvalReason = 'Tell the approver why.'
  return p
}
