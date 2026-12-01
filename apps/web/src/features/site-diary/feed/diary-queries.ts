import { ORPCError } from '@orpc/client'
import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import type { DiaryDetail, ListDiaryInput, ListIssuesInput } from '@vento/shared'
import { orpc } from '@/lib/orpc'

/*
 * The diary's and issues' reads. Thumbnails are 5-minute links (decision 0025), so a read that
 * carries links goes stale, and refetches while on screen, a little before they stop working.
 */

export const DIARY_PAGE_SIZE = 20
export const ISSUES_PAGE_SIZE = 25

const STALE_MS = 30_000
/** Fetch new links this long before the old ones end. */
const LINK_MARGIN_MS = 45_000

/** Until the links in a read need replacing; null when it carries none. */
export function msUntilLinksEnd(linksExpireAt: string | null, now = Date.now()): number | null {
  if (!linksExpireAt) return null
  return Math.max(0, Date.parse(linksExpireAt) - now - LINK_MARGIN_MS)
}

type WithLinks = { linksExpireAt: string | null } | undefined

const staleFor = (data: WithLinks) => {
  const left = msUntilLinksEnd(data?.linksExpireAt ?? null)
  return left === null ? STALE_MS : Math.min(STALE_MS, left)
}
const refetchFor = (data: WithLinks) => {
  const left = msUntilLinksEnd(data?.linksExpireAt ?? null)
  return left === null ? false : Math.max(left, 5_000)
}

/** The rows' earliest link end; null when none carries a link. */
export function listLinkEnd(
  data: { items: { linksExpireAt: string | null }[] } | undefined,
): string | null {
  const ends = (data?.items ?? []).flatMap((i) => (i.linksExpireAt ? [i.linksExpireAt] : []))
  return ends.sort()[0] ?? null
}

const listLinks = (data: { items: { linksExpireAt: string | null }[] } | undefined) => {
  const end = listLinkEnd(data)
  return end === null ? undefined : { linksExpireAt: end }
}

export function diaryListQuery(input: ListDiaryInput) {
  return orpc.projects.diary.list.queryOptions({
    input: { pageSize: DIARY_PAGE_SIZE, ...input },
    staleTime: (q) => staleFor(listLinks(q.state.data)),
    refetchInterval: (q) => refetchFor(listLinks(q.state.data)),
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/** The photos' links: the soonest a visible photo's thumbnail stops working. */
const detailLinks = (data: DiaryDetail | undefined): WithLinks =>
  data ? { linksExpireAt: data.linksExpireAt } : undefined

export function diaryEntryQuery(id: string) {
  return orpc.projects.diary.get.queryOptions({
    input: { id },
    staleTime: (q) => staleFor(detailLinks(q.state.data)),
    refetchInterval: (q) => refetchFor(detailLinks(q.state.data)),
    retry: 1,
  })
}

/** One issue, for a shared `?issue=` link that isn't on a list already read. */
export function issueQuery(id: string) {
  return orpc.projects.issues.get.queryOptions({
    input: { id },
    staleTime: (q) => staleFor(q.state.data),
    refetchInterval: (q) => refetchFor(q.state.data),
    retry: (count, error) => !isNotFound(error) && count < 1,
  })
}

const isNotFound = (error: unknown) => error instanceof ORPCError && error.code === 'NOT_FOUND'

export function issuesListQuery(input: ListIssuesInput) {
  return orpc.projects.issues.list.queryOptions({
    input: { pageSize: ISSUES_PAGE_SIZE, ...input },
    staleTime: (q) => staleFor(listLinks(q.state.data)),
    refetchInterval: (q) => refetchFor(listLinks(q.state.data)),
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/** After an entry changes: the feeds, the issues and Home's site parts. */
export function invalidateSite(queryClient: QueryClient): void {
  for (const key of [
    orpc.projects.diary.list.key(),
    orpc.projects.issues.list.key(),
    orpc.projects.home.key(),
  ]) {
    void queryClient.invalidateQueries({ queryKey: key })
  }
}

/** A write that answers with the entry: show it at once, refresh the lists. */
export function refreshEntry(queryClient: QueryClient, entry: DiaryDetail): void {
  queryClient.setQueryData(diaryEntryQuery(entry.id).queryKey, entry)
  invalidateSite(queryClient)
}
