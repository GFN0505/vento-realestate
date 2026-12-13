import { orpc } from '@/lib/orpc'

/*
 * Branding's reads. The view carries a 5-minute logo link, so it goes stale well inside that.
 * No copy and no zod here: the route's loader imports it.
 */

const STALE_MS = 60_000

/** The organization's brand, or with `entityId` that company's (its own or "same"). */
export function brandingQuery(entityId?: string) {
  return orpc.branding.get.queryOptions({
    input: entityId ? { entityId } : {},
    staleTime: STALE_MS,
    retry: 1,
  })
}

export const brandingKey = () => orpc.branding.key()
