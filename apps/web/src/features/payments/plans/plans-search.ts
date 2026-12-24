import { uuidParam } from '@vento/ui/lib/search-params'

/*
 * Settings → Payment plans' address: `?status=retired` for the Retired chip, `?plan=new` for the
 * New plan sheet, `?plan=<id>` for one plan's sheet. Hand-written, not zod: route search
 * validation runs in the entry bundle (bundle-check allows this one file).
 */

export type PlansSearch = {
  /** Live is the bare address. */
  status?: 'retired'
  plan?: string
}

export function validatePlansSearch(search: Record<string, unknown>): PlansSearch {
  return {
    status: search.status === 'retired' ? 'retired' : undefined,
    plan: search.plan === 'new' ? 'new' : uuidParam(search.plan),
  }
}
