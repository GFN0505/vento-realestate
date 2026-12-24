import { readItem, writeItem } from '@vento/ui/lib/storage'
import { type PosListSearch, validatePosListSearch } from './pos-list-search'

/*
 * Where "Purchase orders" on a PO (or the new-PO form) opened from the list goes back to: the
 * list as the person left it (chip, search, page). Kept for this tab only; the company and
 * project are the shell's and travel with the address anyway.
 */

const KEY = 'vento-po-list'

export function rememberPosList(search: PosListSearch): void {
  const { status, q, page } = search
  writeItem(KEY, JSON.stringify({ status, q, page }), 'session')
}

/** The list's last chip, search and page, read as the address would be. */
export function lastPosList(): PosListSearch {
  try {
    return validatePosListSearch(JSON.parse(readItem(KEY, 'session') ?? '{}'))
  } catch {
    return {}
  }
}
