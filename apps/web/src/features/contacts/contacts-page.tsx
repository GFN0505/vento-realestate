import { useQuery } from '@tanstack/react-query'
import type { ContactRole } from '@vento/shared'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { PageHeader } from '@vento/ui/components/page-header'
import { SearchField } from '@vento/ui/components/search-field'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { useEffect } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { CHIP_ROW } from '@/features/projects/costs/chip-row'
import { canView, navItem } from '@/features/shell/nav'
import { usePageTitle } from '@/features/shell/use-page-title'
import { TeamPagination } from '@/features/team/team-pagination'
import { can } from '@/lib/permissions'
import { CONTACTS_COPY, type RoleChip, roleChips } from './contact-words'
import { ContactsCards } from './contacts-cards'
import { CONTACTS_PAGE_SIZE, contactsListInput, contactsListQuery } from './contacts-queries'
import { contactsRoute } from './contacts-route'
import { type ContactsSearch, validateContactsSearch } from './contacts-search'
import { ContactsEmpty, ContactsSkeleton, LoadError } from './contacts-states'
import { ContactsTable } from './contacts-table'

/**
 * Contacts (pattern: list; owner answer 9): one list of every person and company whose roles
 * this viewer may see. Buyers come with Sales; vendors and contractors also need Projects and
 * purchasing, as on Vendors. A row opens the profile. Adding happens where each role lives (Sales
 * → Buyers, Vendors), so the page has no primary action of its own.
 */
export function ContactsPage() {
  usePageTitle(CONTACTS_COPY.title, { module: 'sales' })
  const access = useEffectiveAccess()
  const phone = useMediaQuery(PHONE_QUERY)
  const search = contactsRoute.useSearch({ select: validateContactsSearch })
  const navigate = contactsRoute.useNavigate()
  const list = useQuery(contactsListQuery(contactsListInput(search)))
  const data = list.data
  const visible: ContactRole[] = canView(access, navItem('vendors'))
    ? ['buyer', 'vendor', 'contractor']
    : ['buyer']

  const update = (patch: Partial<ContactsSearch>) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true })
  const filtered = Boolean(search.q || search.role)
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && search.page)
      void navigate({ search: (prev) => ({ ...prev, page: undefined }), replace: true })
  }, [pastEnd, search.page, navigate])

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={CONTACTS_COPY.title} description={CONTACTS_COPY.description} />
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
        <SearchField
          id="contacts-search"
          value={search.q}
          onSearch={(q) => update({ q, page: undefined })}
          label={CONTACTS_COPY.search}
          placeholder={CONTACTS_COPY.search}
          className="shrink-0 md:w-72"
        />
        {visible.length > 1 && (
          <FilterChips<RoleChip>
            label="Show"
            chips={roleChips(visible)}
            value={search.role ?? 'all'}
            onChange={(chip) =>
              update({ role: chip === 'all' ? undefined : chip, page: undefined })
            }
            className={CHIP_ROW}
          />
        )}
      </div>
      <div
        aria-busy={list.isFetching || undefined}
        className={cn(
          'flex flex-col gap-4 transition-opacity duration-150',
          list.isPlaceholderData && list.isFetching && 'opacity-60',
        )}
      >
        {list.isError && !data ? (
          <LoadError
            message={CONTACTS_COPY.loadError}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : !data || pastEnd ? (
          <ContactsSkeleton phone={phone} />
        ) : data.items.length === 0 ? (
          <ContactsEmpty
            filtered={filtered}
            onClear={() => update({ q: undefined, role: undefined, page: undefined })}
            canAddBuyer={can(access.permissions, 'sales', 'create')}
          />
        ) : phone ? (
          <ContactsCards rows={data.items} />
        ) : (
          <ContactsTable rows={data.items} />
        )}
        {data && (
          <TeamPagination
            page={search.page ?? 1}
            pageSize={CONTACTS_PAGE_SIZE}
            total={data.total}
            onPage={(page) =>
              void navigate({ search: (prev) => ({ ...prev, page: page > 1 ? page : undefined }) })
            }
          />
        )}
      </div>
    </div>
  )
}
