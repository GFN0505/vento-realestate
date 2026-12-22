import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'
import { orpc } from '@/lib/orpc'
import { can } from '@/lib/permissions'
import { type ContactsSearch, validateContactsSearch } from './contacts-search'

/*
 * Contacts' reads, shared by the directory, the profile and its cards. No zod and no copy here:
 * the route's loader imports it.
 */

const STALE_MS = 30_000
export const CONTACTS_PAGE_SIZE = 50
export const CONTACT_ACTIVITY_PAGE_SIZE = 10

export function contactsListInput(
  search: Pick<ContactsSearch, 'q' | 'role' | 'sort' | 'dir' | 'page'>,
) {
  const sort = search.sort ?? 'name'
  return {
    page: search.page ?? 1,
    pageSize: CONTACTS_PAGE_SIZE,
    q: search.q,
    role: search.role,
    sort,
    dir: search.dir ?? (sort === 'name' ? ('asc' as const) : ('desc' as const)),
  }
}

export function contactsListQuery(input: ReturnType<typeof contactsListInput>) {
  return orpc.sales.contacts.list.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export function contactQuery(id: string) {
  return orpc.sales.contacts.get.queryOptions({ input: { id }, staleTime: STALE_MS, retry: 1 })
}

export function contactActivityQuery(id: string, page: number) {
  return orpc.sales.contacts.activity.queryOptions({
    input: { id, page, pageSize: CONTACT_ACTIVITY_PAGE_SIZE },
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/** The KYC card's read (Compliance view). Kept here so the profile's loader can start it. */
export function kycQuery(contactId: string) {
  return orpc.sales.kyc.get.queryOptions({ input: { contactId }, staleTime: STALE_MS, retry: 1 })
}

export function prefetchContacts(queryClient: QueryClient, search: Record<string, unknown>): void {
  void queryClient.prefetchQuery(
    contactsListQuery(contactsListInput(validateContactsSearch(search))),
  )
}

/**
 * The profile, its activity and (for people who handle KYC) the KYC card, side by side. A
 * contact that isn't a buyer answers the KYC read with NOT_FOUND, which nothing shows.
 */
export function prefetchContact(queryClient: QueryClient, id: string): void {
  void queryClient.prefetchQuery(contactQuery(id))
  void queryClient.prefetchQuery(contactActivityQuery(id, 1))
  const access = effectiveAccessFrom(queryClient)
  if (access && can(access.permissions, 'compliance', 'view')) {
    void queryClient.prefetchQuery(kycQuery(id))
  }
}
