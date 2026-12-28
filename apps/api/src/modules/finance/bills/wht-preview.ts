import {
  billLineWht,
  Decimal,
  type StatutoryCode,
  smallBusinessWhtNote,
  toMoneyString,
  WHT_PREVIEW_NOTE,
  type WhtCategory,
  type WhtPreview,
  whtRuleCode,
} from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { findRuleOn, type StatutoryRule } from '@/platform/statutory'

// The WHT preview (Finance slice 8 plan §2, §5; spec Q15): per line, the rule for its category
// and the vendor's residency in force on `asOf` (Lagos today), doubled by the no-TIN rule when the
// vendor has no tax ID on file. Shown, never stored: slice 9 works it out again on the payment
// date. A category with no rule on the day, or a vendor without a TIN when the no-TIN rule is
// missing, is `missing` with no rate and no amount, never 0%. None has no line. A vendor ticked
// small business gets a note with the monthly limit read from its rule; the amounts stay "about".
// Every rate comes from `statutory_rules`; nothing here holds one.

export type WhtVendor = {
  resident: boolean
  smallBusiness?: boolean
  taxId: { last4: string } | null
}
export type WhtLine = { position: number; whtCategory: WhtCategory; amount: string }

/** The rules a preview reads, each asked once per code. */
function ruleReader(tx: DbOrTx, asOf: string) {
  const asked = new Map<StatutoryCode, Promise<StatutoryRule | null>>()
  return (code: StatutoryCode) => {
    let found = asked.get(code)
    if (!found) {
      found = findRuleOn(tx, code, asOf)
      asked.set(code, found)
    }
    return found
  }
}

export async function whtPreviewOf(
  tx: DbOrTx,
  vendor: WhtVendor,
  lines: readonly WhtLine[],
  asOf: string,
): Promise<WhtPreview> {
  const rule = ruleReader(tx, asOf)
  const doubled = vendor.taxId === null
  const multiplierRule = doubled ? await rule('wht.no_tin_multiplier') : null
  let verified = !doubled || (multiplierRule?.verifiedAt ?? null) !== null
  let total = new Decimal(0)
  const out: WhtPreview['lines'] = []
  for (const l of lines) {
    const code = whtRuleCode(l.whtCategory, vendor.resident)
    if (!code) continue
    const r = await rule(code)
    const multiplier = doubled ? (multiplierRule?.value ?? null) : '1'
    if (!r || multiplier === null) {
      out.push({
        position: l.position,
        category: l.whtCategory,
        rate: null,
        doubled,
        amount: null,
        missing: true,
      })
      continue
    }
    if (r.verifiedAt === null) verified = false
    const amount = billLineWht(l.amount, r.value, multiplier)
    total = total.plus(amount)
    out.push({
      position: l.position,
      category: l.whtCategory,
      rate: new Decimal(r.value).times(multiplier).toFixed(4),
      doubled,
      amount,
      missing: false,
    })
  }
  const limit = vendor.smallBusiness ? await rule('wht.small_business_monthly_limit') : null
  if (limit && limit.verifiedAt === null) verified = false
  return {
    asOf,
    lines: out,
    total: toMoneyString(total),
    verified,
    note: WHT_PREVIEW_NOTE,
    smallBusinessNote: limit ? smallBusinessWhtNote(limit.value) : null,
  }
}
