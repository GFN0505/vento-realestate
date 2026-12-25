import {
  ACCOUNT_SUBTYPE_CLASS,
  ACCOUNT_SUBTYPES,
  type AccountClass,
  type AccountSubtype,
  CLASS_OF_FIRST_DIGIT,
} from '@vento/shared'

/*
 * Add account's defaults (Finance slice 2 plan §7): the first digit of the code picks the class
 * and a usual type, kept editable; and the next free code in the range typed ("6150 is free").
 */

/** The usual type for a new account by its first digit (6 is running costs, 7 finance costs…). */
const TYPE_OF_FIRST_DIGIT: Readonly<Record<string, AccountSubtype>> = {
  '1': 'fixed_asset',
  '2': 'accrual',
  '3': 'equity_capital',
  '4': 'other_income',
  '5': 'cost_of_sales',
  '6': 'operating_expense',
  '7': 'finance_cost',
  '8': 'income_tax',
}

/** The class and type a code starts as, or null before a first digit 1 to 8. */
export function defaultsForCode(
  code: string,
): { class: AccountClass; subtype: AccountSubtype } | null {
  const digit = code.trim().slice(0, 1)
  const cls = CLASS_OF_FIRST_DIGIT[digit]
  const subtype = TYPE_OF_FIRST_DIGIT[digit]
  return cls && subtype ? { class: cls, subtype } : null
}

/** The types in a class, in the contract's order. */
export function subtypesOf(cls: AccountClass): AccountSubtype[] {
  return ACCOUNT_SUBTYPES.filter((s) => ACCOUNT_SUBTYPE_CLASS[s] === cls)
}

/**
 * The next free code at or after what's typed, in steps of 10 and within its first digit's range:
 * "61" → 6100, 6110… the first one not taken. A full code that's free is itself. Null when nothing
 * is typed yet, the start isn't 1 to 8, or the range is full.
 */
export function nextFreeCode(typed: string, taken: ReadonlySet<string>): string | null {
  const digits = typed.trim()
  if (!/^[1-8][0-9]{0,3}$/.test(digits)) return null
  if (digits.length === 4 && !taken.has(digits)) return digits
  const first = Number(digits.slice(0, 1))
  // A full taken code looks on from the next ten; a part code from its start ("61" → 6100).
  const start =
    digits.length === 4 ? Math.floor(Number(digits) / 10) * 10 + 10 : Number(digits.padEnd(4, '0'))
  for (let n = start; n < (first + 1) * 1000; n += 10) {
    const code = String(n)
    if (!taken.has(code)) return code
  }
  return null
}

/** Who has a code already: "Marketing" for 6100, or null when it's free. */
export function usedBy(
  code: string,
  chart: readonly { code: string; name: string }[],
): string | null {
  return chart.find((a) => a.code === code.trim())?.name ?? null
}
