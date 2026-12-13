import { orpc } from '@/lib/orpc'

/** A project's letter terms, or the placeholder. */
export function letterTermsQuery(projectId: string) {
  return orpc.sales.letterTerms.get.queryOptions({
    input: { projectId },
    staleTime: 60_000,
    retry: 1,
  })
}
