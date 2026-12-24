import { oneOf, pageParam, textParam } from '@vento/ui/lib/search-params'

/*
 * The Contacts addresses (Sales slice 2 plan §8): `/contacts?role=buyer&q=eze` and
 * `/contacts/<id>?sheet=kyc&from=buyers`. One reader for both (they're one route). Hand-written,
 * not zod, and nothing from the shared catalogs: route search validation runs in the entry
 * bundle (bundle-check allows this one file).
 */

export type ContactsSearch = {
  q?: string
  role?: 'buyer' | 'vendor' | 'contractor'
  sort?: 'name' | 'updated'
  dir?: 'asc' | 'desc'
  page?: number
  /**
   * The profile's sheets and dialogs: Edit buyer, the KYC sheet, Add as buyer, Verify KYC and
   * Flag. In the address so Back closes them and a link opens one.
   */
  sheet?: 'edit' | 'kyc' | 'add-role' | 'verify' | 'flag'
  /** Opened from Sales → Buyers: the back link says "Buyers" and goes there. */
  from?: 'buyers'
}

export function validateContactsSearch(search: Record<string, unknown>): ContactsSearch {
  return {
    q: textParam(search.q, 60),
    role: oneOf(search.role, ['buyer', 'vendor', 'contractor'] as const),
    sort: oneOf(search.sort, ['name', 'updated'] as const),
    dir: oneOf(search.dir, ['asc', 'desc'] as const),
    page: pageParam(search.page),
    sheet: oneOf(search.sheet, ['edit', 'kyc', 'add-role', 'verify', 'flag'] as const),
    from: oneOf(search.from, ['buyers'] as const),
  }
}
