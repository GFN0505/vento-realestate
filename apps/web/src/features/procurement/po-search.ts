import { isUuid, oneOf, uuidParam } from '@vento/ui/lib/search-params'

/*
 * The purchase order addresses: `/purchase-orders/new?request=<id>&lines=<id>,<id>&vendor=<id>`
 * (the project is the shell's `?project=`) and `/purchase-orders/<id>?edit=1&dialog=close`, or
 * `?grn=<id>` for a delivery's sheet; `?from=list` when opened from the Purchase orders list. One
 * reader for both (they're one route). Hand-written, not zod: route search validation runs in
 * the entry bundle (bundle-check allows this one file).
 */

export type PoSearch = {
  /** New: the request whose lines it orders. */
  request?: string
  /** New, with `request`: only these request lines (converting in parts); absent is all waiting. */
  lines?: string
  /** New: the vendor picked already (the vendor profile's New purchase order). */
  vendor?: string
  /** A draft's Edit: the form, on the PO's own address. */
  edit?: true
  /** Close PO or Cancel PO: the reason dialog. */
  dialog?: 'close' | 'cancel'
  /** A delivery's sheet (goods received). */
  grn?: string
  /** Opened from the Purchase orders list: the back link returns there, with its filters. */
  from?: 'list'
}

const MAX_LINES = 50

/** Up to 50 request line ids, comma-separated; anything else is dropped. */
function lineIds(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const ids = value.split(',').filter(isUuid).slice(0, MAX_LINES)
  return ids.length > 0 ? ids.join(',') : undefined
}

export function validatePoSearch(search: Record<string, unknown>): PoSearch {
  const request = uuidParam(search.request)
  return {
    request,
    lines: request ? lineIds(search.lines) : undefined,
    vendor: uuidParam(search.vendor),
    edit: search.edit === true || search.edit === 1 || search.edit === '1' || undefined,
    dialog: oneOf(search.dialog, ['close', 'cancel'] as const),
    grn: uuidParam(search.grn),
    from: oneOf(search.from, ['list'] as const),
  }
}
