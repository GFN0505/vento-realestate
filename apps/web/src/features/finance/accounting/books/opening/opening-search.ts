import { WORKED_OUT_KINDS, type WorkedOutKind } from '@vento/shared'
import { oneOf, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Opening balances' address (plan §8): `?entity=<company>` with `?sheet=line` (Add line),
 * `?sheet=line&line=<id>` (Edit), `?sheet=import` or `?sheet=worked&kind=buyer_money_held`. Read in
 * the page's own chunk; the API checks everything again.
 */

export type OpeningSearch = {
  entity?: string
  sheet?: 'line' | 'import' | 'worked'
  line?: string
  kind?: WorkedOutKind
}

export function validateOpeningSearch(search: Record<string, unknown>): OpeningSearch {
  const sheet = oneOf(search.sheet, ['line', 'import', 'worked'] as const)
  const kind = oneOf(search.kind, WORKED_OUT_KINDS)
  // The worked-out sheet with no line behind it never opens.
  const open = sheet === 'worked' && !kind ? undefined : sheet
  return {
    entity: uuidParam(search.entity),
    sheet: open,
    line: open === 'line' ? uuidParam(search.line) : undefined,
    kind: open === 'worked' ? kind : undefined,
  }
}
