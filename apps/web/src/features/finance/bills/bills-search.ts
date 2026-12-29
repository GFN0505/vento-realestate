import { BILL_CHIPS, type BillChip } from '@vento/shared'
import { oneOf, pageParam, textParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Finance → Bills' address (Finance slice 8 plan §7): `/finance/bills?chip=waiting&q=bua&page=2`,
 * with `&vendor=` and `&project=` narrowing it (`&pick=pay` when ⌘K's Record bill payment brought
 * them, to pick a bill); a bill at `/finance/bills/<id>` (`?sheet=void` for Void bill,
 * `?sheet=send` for Send for approval, `?sheet=pay` for Record payment, `?sheet=reverse&payment=`
 * for Reverse payment, `?edit=1` for a draft's form); New bill at `/finance/bills/new?vendor=&po=`. The
 * company is the shell's `?entity`. Hand-written and read in the pages' own chunk: the route
 * takes the address as typed, so this parser stays out of Home's first load.
 */

export type BillsSearch = {
  /** To pay is the default and stays out of the address. */
  chip?: Exclude<BillChip, 'to_pay'>
  q?: string
  vendor?: string
  project?: string
  page?: number
  /**
   * On a bill: Void bill, Send for approval (New bill's Send lands here), Record payment, or
   * Reverse payment (with `payment`).
   */
  sheet?: 'void' | 'send' | 'pay' | 'reverse'
  /** Reverse payment: the payment it reverses. */
  payment?: string
  /** The list, from ⌘K's Record bill payment: "Pick a bill to pay". */
  pick?: 'pay'
  /** On a draft: its form. */
  edit?: true
  /** New bill: the purchase order it starts from. */
  po?: string
}

const CHIPS = BILL_CHIPS.filter((c): c is Exclude<BillChip, 'to_pay'> => c !== 'to_pay')

export function validateBillsSearch(search: Record<string, unknown>): BillsSearch {
  return {
    chip: oneOf(search.chip, CHIPS),
    q: textParam(search.q, 40),
    vendor: uuidParam(search.vendor),
    project: uuidParam(search.project),
    page: pageParam(search.page),
    sheet: oneOf(search.sheet, ['void', 'send', 'pay', 'reverse'] as const),
    payment: uuidParam(search.payment),
    pick: oneOf(search.pick, ['pay'] as const),
    edit: search.edit === true || search.edit === '1' || search.edit === 1 || undefined,
    po: uuidParam(search.po),
  }
}
