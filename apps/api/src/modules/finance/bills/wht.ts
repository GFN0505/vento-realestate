import {
  BANK_NOT_POSITIVE_MESSAGE,
  crossesLimitWords,
  Decimal,
  lineBases,
  noTinWords,
  type PayRefusal,
  paymentTotals,
  type StatutoryCode,
  smallPayerExempt,
  smallPayerWords,
  smallSupplierWords,
  toMoneyString,
  type WhtCategory,
  type WhtExemption,
  whtAuthorityOf,
  whtLine,
  whtRuleCode,
  whtStateMissingMessage,
} from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { findRuleOn, missingText, type StatutoryRule } from '@/platform/statutory'
import {
  monthBefore,
  type PayBill,
  type Payee,
  payerIsSmall,
  readPayee,
  type WhtBillLine,
  whtBillLines,
} from './pay-facts'

// The WHT engine (Finance slice 9 plan §2 rules 7–10, §5; decisions 0062 and 0083): the one
// function a payment, its preview and the bill's slice 8 preview call. Per line, on the before-VAT
// part being settled, at the rule for the category and the vendor's residency on the paid-on day;
// × the no-TIN rule without a tax ID; the declared small supplier's rule with one; the small
// paying company's monthly limit; then who receives it. A missing rule refuses the whole payment,
// never 0%. Every rate, multiplier and limit is read from statutory_rules, each code once.

export type WorkedLine = {
  billLineId: string
  position: number
  description: string
  category: WhtCategory
  lineAmount: string
  base: string
  ruleId: string | null
  /** The rule's own rate ("2.0000"). */
  rate: string | null
  multiplierRuleId: string | null
  multiplier: string
  amount: string
  authority: 'nrs' | 'state' | null
  authorityState: Payee['state']
  exemption: WhtExemption | null
  /** No rule for the category on the day (the line's figure is unknown). */
  missing: boolean
}

export type Worked = {
  settle: string
  settlesRest: boolean
  lines: WorkedLine[]
  wht: string
  bank: string
  notes: string[]
  /** The small-supplier, small-payer or crossing note alone (the bill's preview shows it). */
  exemptionNote: string | null
  verified: boolean
  refusal: PayRefusal | null
  payee: Payee
  payerSmall: boolean
  monthBefore: string
  smallLimitRuleId: string | null
}

export type WhtInput = {
  lines: readonly WhtBillLine[]
  total: string
  settle: string
  settlesRest: boolean
  paidOn: string
  payee: Payee
  payer: { name: string; small: boolean }
  monthBefore: string
}

/** Each code asked once per call. */
function ruleReader(tx: DbOrTx, day: string) {
  const asked = new Map<StatutoryCode, Promise<StatutoryRule | null>>()
  const used: StatutoryRule[] = []
  const read = async (code: StatutoryCode) => {
    let found = asked.get(code)
    if (!found) {
      found = findRuleOn(tx, code, day)
      asked.set(code, found)
    }
    const rule = await found
    if (rule && !used.includes(rule)) used.push(rule)
    return rule
  }
  return { read, verified: () => used.every((r) => r.verifiedAt !== null) }
}

const missing = (code: StatutoryCode, day: string): PayRefusal => ({
  reason: 'wht_rule_missing',
  message: missingText(code, day),
})

/** The WHT lines, notes and totals for one payment, or the refusal that stops it. */
export async function whtFor(
  tx: DbOrTx,
  input: WhtInput,
): Promise<Omit<Worked, 'payee' | 'payerSmall' | 'monthBefore'>> {
  const { payee, paidOn } = input
  const rules = ruleReader(tx, paidOn)
  const bases = lineBases(input.lines, input.total, input.settle, input.settlesRest)
  const taxed = input.lines.some((l) => l.category !== 'none')
  const notes: string[] = []
  let refusal: PayRefusal | null = null
  const refuse = (r: PayRefusal) => {
    refusal ??= r
  }

  const noTin = taxed && !payee.hasTaxId ? await rules.read('wht.no_tin_multiplier') : null
  if (taxed && !payee.hasTaxId && !noTin) refuse(missing('wht.no_tin_multiplier', paidOn))
  // A small *company* exemption (0083): a person's declaration never counts, wherever it came from.
  const declared = taxed && payee.kind === 'company' && payee.smallDeclared && payee.hasTaxId
  const supplier = declared ? await rules.read('wht.small_supplier_multiplier') : null
  if (declared && !supplier) refuse(missing('wht.small_supplier_multiplier', paidOn))
  const supplierExempt = supplier !== null && new Decimal(supplier.value).isZero()
  if (supplierExempt) notes.push(smallSupplierWords(payee.name))

  // The limit is frozen on every payment of a small company, so it is read whenever ticked.
  const limit = input.payer.small ? await rules.read('wht.small_business_monthly_limit') : null
  if (input.payer.small && !limit) refuse(missing('wht.small_business_monthly_limit', paidOn))
  const small =
    limit && payee.hasTaxId && taxed && !supplierExempt
      ? smallPayerExempt({ monthBefore: input.monthBefore, bases, limit: limit.value })
      : null
  if (small?.exempt && limit) {
    notes.push(
      smallPayerWords({
        company: input.payer.name,
        vendor: payee.name,
        limit: limit.value,
        soFar: input.monthBefore,
      }),
    )
  } else if (small?.crosses && limit) {
    notes.push(crossesLimitWords(payee.name, limit.value))
  }

  const authority = whtAuthorityOf(payee)
  const lines: WorkedLine[] = []
  for (const [i, l] of input.lines.entries()) {
    const base = bases[i] ?? '0.00'
    const out: WorkedLine = {
      billLineId: l.id,
      position: l.position,
      description: l.description,
      category: l.category,
      lineAmount: l.amount,
      base,
      ruleId: null,
      rate: null,
      multiplierRuleId: null,
      multiplier: '1',
      amount: '0.00',
      authority: null,
      authorityState: null,
      exemption: null,
      missing: false,
    }
    lines.push(out)
    const code = whtRuleCode(l.category, payee.resident)
    if (!code) {
      out.exemption = 'none_category'
      continue
    }
    const rule = await rules.read(code)
    if (!rule) {
      out.missing = true
      refuse(missing(code, paidOn))
      continue
    }
    out.ruleId = rule.id
    out.rate = rule.value
    if (supplierExempt && supplier) {
      out.exemption = 'small_supplier'
      out.multiplierRuleId = supplier.id
      out.multiplier = supplier.value
      continue
    }
    if (small?.exempt) {
      out.exemption = 'small_payer'
      continue
    }
    const multiplier = noTin ?? supplier
    if (multiplier && !new Decimal(multiplier.value).eq(1)) {
      out.multiplierRuleId = multiplier.id
      out.multiplier = multiplier.value
    }
    if (!noTin && !payee.hasTaxId) {
      out.missing = true
      continue
    }
    out.amount = whtLine({ base, rate: rule.value, multiplier: out.multiplier })
    if ('missing' in authority) {
      refuse({ reason: 'wht_state_missing', message: whtStateMissingMessage(payee.name) })
      continue
    }
    out.authority = authority.authority
    out.authorityState = authority.state
  }
  const exemptionNote = notes[0] ?? null
  if (noTin) {
    const first = lines.find((l) => l.rate !== null)?.rate ?? null
    notes.unshift(noTinWords(payee.name, payee.kind, first))
  }
  const totals = paymentTotals(
    lines.map((l) => l.amount),
    input.settle,
  )
  if (!totals.positive && new Decimal(input.settle).gt(0)) {
    refuse({ reason: 'bank_not_positive', message: BANK_NOT_POSITIVE_MESSAGE })
  }
  return {
    settle: toMoneyString(input.settle),
    settlesRest: input.settlesRest,
    lines,
    wht: totals.wht,
    bank: totals.bank,
    notes: notes.slice(0, 5),
    exemptionNote,
    verified: rules.verified(),
    refusal,
    smallLimitRuleId: limit?.id ?? null,
  }
}

/**
 * The engine with the bill's own facts read now: its lines and earlier bases, the vendor, the
 * paying company's setting and the month so far. `pay` calls it after taking its locks.
 */
export async function whtForBill(
  tx: DbOrTx,
  organizationId: string,
  bill: PayBill,
  p: { settle: string; paidOn: string },
): Promise<Worked | null> {
  const payee = await readPayee(tx, organizationId, bill.vendorId, p.paidOn)
  if (!payee) return null
  const left = new Decimal(bill.total).minus(bill.paid)
  const settlesRest = new Decimal(p.settle).eq(left)
  const small = await payerIsSmall(tx, organizationId, bill.entityId)
  const before = small
    ? await monthBefore(tx, organizationId, {
        entityId: bill.entityId,
        vendorId: bill.vendorId,
        paidOn: p.paidOn,
      })
    : '0.00'
  const worked = await whtFor(tx, {
    lines: await whtBillLines(tx, organizationId, bill.id),
    total: bill.total,
    settle: p.settle,
    settlesRest,
    paidOn: p.paidOn,
    payee,
    payer: { name: bill.companyName, small },
    monthBefore: before,
  })
  return { ...worked, payee, payerSmall: small, monthBefore: toMoneyString(before) }
}
