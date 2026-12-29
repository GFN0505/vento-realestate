import { Decimal, toMoneyString, WHT_PREVIEW_NOTE, type WhtPreview } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import type { PayBill } from './pay-facts'
import { shownLine } from './pay-read'
import { type Worked, whtForBill } from './wht'

// The bill page's WHT preview (Finance slice 8 plan §2; slice 9 plan §5): the payment engine for
// all that is left, paid today in Lagos, so the bill page and the Record payment sheet never
// disagree. Shown, never stored: the payment works it out again on its own day. A category with no
// rule on the day is `missing`, never 0%; None has no line. Null with nothing left to pay.

/** Pure: the engine's lines as the preview shows them. */
export function previewFromWorked(
  w: Pick<Worked, 'lines' | 'wht' | 'verified' | 'exemptionNote'>,
  asOf: string,
): WhtPreview {
  return {
    asOf,
    lines: w.lines
      .filter((l) => l.category !== 'none')
      .map((l) => {
        const shown = shownLine(l)
        return {
          position: l.position,
          category: l.category,
          rate: l.missing ? null : shown.rate,
          doubled: !l.missing && shown.doubled,
          amount: l.missing ? null : l.amount,
          missing: l.missing,
        }
      }),
    total: w.wht,
    verified: w.verified,
    note: WHT_PREVIEW_NOTE,
    smallBusinessNote: w.exemptionNote,
  }
}

export async function whtPreviewOf(
  tx: DbOrTx,
  organizationId: string,
  bill: PayBill,
  asOf: string,
): Promise<WhtPreview | null> {
  const left = new Decimal(bill.total).minus(bill.paid)
  if (left.lte(0)) return null
  const w = await whtForBill(tx, organizationId, bill, {
    settle: toMoneyString(left),
    paidOn: asOf,
  })
  return w && previewFromWorked(w, asOf)
}
