import { Decimal, type SettlementCheck, toMoneyString } from '@vento/shared'

// The settlement check (Finance slice 13 plan §2 rule 4, decision 0092). Pure, Decimal only: what
// Vento expected Paystack to pay for a settlement's payments, from its own transactions, against
// what Paystack says it paid. The first that applies:
//   not_naira  the settlement isn't in naira: stored, never posted (no rate, §13 Q5);
//   unknown    a payment Vento couldn't place, after three days (rule 3);
//   differs    expected ≠ Paystack's `total_amount`; or what it paid (`effective_amount`) isn't
//              `total_amount` less its deductions (money missing that no deduction explains);
//              or a payment already paid out by another settlement (never relinked);
//   deducted   Paystack took deductions (a refund or chargeback; *unverified* meaning);
//   agrees     none of these.
// expected = Σ (charged − fees) over the payments Vento knows, each fee from its transaction or,
// when Verify gave none, from Paystack's settlement line. A payment with neither counts its fee as
// nothing, so the settlement differs by it rather than guessing.

/** One payment of the settlement, as Vento holds it (null: no transaction of this lineage). */
export type KnownPayment = {
  reference: string
  /** What Paystack took (the transaction's charged amount), naira. */
  charged: string
  /** The transaction's fee, naira; null when Verify gave none. */
  fees: string | null
  /** The settlement that already paid it out, when another one did. */
  settledElsewhere: boolean
}

export type CheckInput = {
  currency: string
  /** Paystack's `total_amount`, naira. */
  totalAmount: string
  /** Paystack's `effective_amount`, naira: what it paid, and what posts. */
  effectiveAmount: string
  /** Paystack's `deductions`, naira; null when it sent none. */
  deductions: string | null
  /** Every line Paystack listed, with the fee on its line (naira; null when none). */
  lines: readonly { reference: string; fees: string | null }[]
  /** The lines' transactions Vento has, by reference. */
  known: ReadonlyMap<string, KnownPayment>
}

export type CheckResult = {
  check: SettlementCheck
  expected: string
  /** What Paystack paid (effectiveAmount) − expected: a deduction shows here too. */
  difference: string
  payments: number
  /** Lines Vento has no transaction for, in Paystack's order. */
  unknown: string[]
  /** Fees to fill on the transactions (Verify gave none), by reference. */
  fillFees: Map<string, string>
}

export function checkSettlement(input: CheckInput): CheckResult {
  let expected = new Decimal(0)
  const unknown: string[] = []
  const fillFees = new Map<string, string>()
  let elsewhere = false
  for (const l of input.lines) {
    const t = input.known.get(l.reference)
    if (!t) {
      unknown.push(l.reference)
      continue
    }
    if (t.settledElsewhere) {
      elsewhere = true
      continue
    }
    const fee = t.fees ?? l.fees
    if (t.fees === null && l.fees !== null) fillFees.set(l.reference, l.fees)
    expected = expected.plus(t.charged).minus(fee ?? 0)
  }
  // A settlement can't be worth less than nothing; a negative here is Vento's records being off,
  // which the difference shows in full.
  const expectedText = toMoneyString(Decimal.max(expected, 0))
  const difference = toMoneyString(new Decimal(input.effectiveAmount).minus(expectedText))
  const deductions = new Decimal(input.deductions ?? 0)
  const deducted = deductions.gt(0)
  const totalDiffers = !new Decimal(input.totalAmount).eq(expectedText)
  // What reached the bank should be the total less what Paystack says it deducted.
  const paidDiffers = !new Decimal(input.effectiveAmount).eq(
    new Decimal(input.totalAmount).minus(deductions),
  )
  const check: SettlementCheck =
    input.currency !== 'NGN'
      ? 'not_naira'
      : unknown.length > 0
        ? 'unknown'
        : elsewhere || totalDiffers || paidDiffers
          ? 'differs'
          : deducted
            ? 'deducted'
            : 'agrees'
  return {
    check,
    expected: expectedText,
    difference,
    payments: input.lines.length,
    unknown,
    fillFees,
  }
}
