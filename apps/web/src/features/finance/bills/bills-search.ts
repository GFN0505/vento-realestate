import { BILL_CHIPS, type BillChip } from '@vento/shared'
import { oneOf, pageParam, textParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Finance → Bills' address (Finance slice 8 plan §7): `/finance/bills?chip=waiting&q=bua&page=2`,
 * with `&vendor=` and `&project=` narrowing it; a bill at `/finance/bills/<id>` (`?sheet=void`
 * for Void bill, `?sheet=send` for Send for approval, `?edit=1` for a draft's form); New bill at `/finance/bills/new?vendor=&po=`. The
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
  /** On a bill: Void bill, or Send for approval (New bill's Send lands here). */
  sheet?: 'void' | 'send'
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
    sheet: oneOf(search.sheet, ['void', 'send'] as const),
    edit: search.edit === true || search.edit === '1' || search.edit === 1 || undefined,
    po: uuidParam(search.po),
  }
}
