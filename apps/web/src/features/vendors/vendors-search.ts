import { oneOf, pageParam, textParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * The vendors addresses: `/vendors?role=contractor&q=bua&sheet=new` and
 * `/vendors/<id>?sheet=registration&renew=<registration id>`. One reader for both (they're one
 * route). Hand-written, not zod: route search validation runs in the entry bundle (bundle-check
 * allows this one file).
 */

export type VendorsSearch = {
  q?: string
  role?: 'vendor' | 'contractor'
  registration?: 'expiring' | 'expired'
  /** The Archived chip. */
  archived?: true
  page?: number
  /** The list's Add vendor; a vendor's Edit vendor, Add registration or Tax details. */
  sheet?: 'new' | 'edit' | 'registration' | 'tax'
  /** With `sheet=registration`: the registration being renewed (its body comes pre-picked). */
  renew?: string
  /** Remove registration: the one the reason dialog is open for. */
  remove?: string
}

/** Filters combine as the API does: a hand-made `?archived=true&role=vendor` is archived vendors. */
export function validateVendorsSearch(search: Record<string, unknown>): VendorsSearch {
  return {
    q: textParam(search.q, 120),
    role: oneOf(search.role, ['vendor', 'contractor'] as const),
    registration: oneOf(search.registration, ['expiring', 'expired'] as const),
    archived: search.archived === true || search.archived === 'true' || undefined,
    page: pageParam(search.page),
    sheet: oneOf(search.sheet, ['new', 'edit', 'registration', 'tax'] as const),
    renew: uuidParam(search.renew),
    remove: uuidParam(search.remove),
  }
}
