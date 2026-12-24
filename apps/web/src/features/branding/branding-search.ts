import { uuidParam } from '@vento/ui/lib/search-params'

/*
 * Settings → Branding's address: `/settings/branding` for the organization's brand,
 * `?company=<id>` for one company's own (opened from its sheet in Settings → Companies).
 * Hand-written, not zod: route search validation runs in the entry bundle (bundle-check allows
 * this one file).
 */

export type BrandingSearch = { company?: string }

export function validateBrandingSearch(search: Record<string, unknown>): BrandingSearch {
  return { company: uuidParam(search.company) }
}
