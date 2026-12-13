import { orpc } from '@/lib/orpc'

/*
 * The price sheet's reads. "As at" is the moment it was read, so they go stale quickly; the
 * preview HTML is the heaviest and is read only once the sheet shows it.
 */

export function priceSheetQuery(projectId: string) {
  return orpc.sales.priceSheet.get.queryOptions({
    input: { projectId },
    staleTime: 15_000,
    retry: 1,
  })
}

export function priceSheetHtmlQuery(projectId: string) {
  return orpc.sales.priceSheet.html.queryOptions({
    input: { projectId },
    staleTime: 15_000,
    retry: 1,
  })
}

export function combinedSheetQuery(entityId: string) {
  return orpc.sales.priceSheet.combined.queryOptions({
    input: { entityId, projectIds: 'all' },
    staleTime: 15_000,
    retry: false,
  })
}

export const priceSheetKey = () => orpc.sales.priceSheet.key()
