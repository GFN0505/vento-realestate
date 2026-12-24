import { oneOf, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Sales → Price lists' address: `/sales/price-lists?list=<id>` opens a list's sheet,
 * `?sheet=new` a blank draft and `?sheet=next` Schedule next phase. The project is the shell's
 * `?project`. Hand-written, not zod (bundle-check allows this one file in the entry).
 */

export const PRICE_LIST_SHEETS = ['new', 'next'] as const
export type PriceListSheetKind = (typeof PRICE_LIST_SHEETS)[number]

export type PriceListsSearch = {
  /** A list's sheet: read-only once approved or waiting, editable while a draft. */
  list?: string
  sheet?: PriceListSheetKind
}

export function validatePriceListsSearch(search: Record<string, unknown>): PriceListsSearch {
  const list = uuidParam(search.list)
  // An old `sheet=edit&list=` link opens the list, which is editable while it's a draft.
  return { list, sheet: list ? undefined : oneOf(search.sheet, PRICE_LIST_SHEETS) }
}
