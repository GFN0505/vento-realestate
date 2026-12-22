import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import type { ContactDetail } from '@vento/shared'
import { ArrowLeftIcon } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { ActivityCard } from '@/features/sales/activity-card'
import { forBuyerQuery } from '@/features/sales/applications/applications-queries'
import { LazyBuyerSheet, preloadBuyerSheet } from '@/features/sales/buyers/buyer-sheet-lazy'
import { KycSection } from '@/features/sales/kyc/kyc-section'
import { canView, navItem } from '@/features/shell/nav'
import { usePageTitle } from '@/features/shell/use-page-title'
import { useOverlayHistory } from '@/lib/overlay-history'
import { can } from '@/lib/permissions'
import { ContactDetails, Relationships } from './contact-cards'
import { ContactHeader } from './contact-header'
import { ContactSkeleton } from './contact-skeleton'
import { CONTACT_ACTIVITY_PAGE_SIZE, contactActivityQuery, contactQuery } from './contacts-queries'
import { contactsRoute } from './contacts-route'
import { type ContactsSearch, validateContactsSearch } from './contacts-search'
import { ContactLoadError } from './contacts-states'
import { useBuyerActions } from './use-buyer-actions'

type Sheet = ContactsSearch['sheet']

// "From their application": its own small chunk, fetched only for a buyer who applied.
const ApplicationCard = lazy(() =>
  import('./application-card').then((m) => ({ default: m.ApplicationCard })),
)

/**
 * A contact's profile (boards ContactProfile, BuyerProfile; detail archetype), which is also a
 * buyer's page (owner answer 9): the header, then KYC for people who handle it, Details,
 * Relationships and "From their application", and Activity. Sheets and dialogs live in the
 * address, so Back closes them.
 */
export function ContactPage({ contactId }: { contactId: string }) {
  const search = contactsRoute.useSearch({ select: validateContactsSearch })
  const navigate = contactsRoute.useNavigate()
  const overlay = useOverlayHistory()
  const query = useQuery(contactQuery(contactId))
  const contact = query.data
  usePageTitle(contact?.name ?? 'Contact', { module: 'sales', recent: contact !== undefined })
  const open = (sheet: Sheet) =>
    overlay.opened(navigate({ search: (prev) => ({ ...prev, sheet }) }))
  const close = () =>
    overlay.close(
      () => void navigate({ search: (prev) => ({ ...prev, sheet: undefined }), replace: true }),
    )
  const fromBuyers = search.from === 'buyers'

  return (
    <div className="flex flex-col gap-5 pb-6">
      <Link
        to={fromBuyers ? '/sales/buyers' : '/contacts/{-$contactId}'}
        params={fromBuyers ? undefined : { contactId: undefined }}
        preload="intent"
        className="inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        {fromBuyers ? 'Buyers' : 'Contacts'}
      </Link>
      {query.isError && !contact ? (
        <ContactLoadError
          error={query.error}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      ) : !contact ? (
        <ContactSkeleton />
      ) : (
        <LoadedContact contact={contact} sheet={search.sheet} open={open} close={close} />
      )}
    </div>
  )
}

type LoadedProps = {
  contact: ContactDetail
  sheet: Sheet
  open: (sheet: Sheet) => void
  close: () => void
}

/**
 * Who sees what (plan §5): Sales view reads the profile; KYC needs Compliance view too (owner
 * answer 10), and its actions Compliance edit. Editing, archiving and adding the buyer role
 * follow the server's `can`, which also knows the shared-field rule. The server refuses the same.
 */
function LoadedContact({ contact: c, sheet, open, close }: LoadedProps) {
  const access = useEffectiveAccess()
  const actions = useBuyerActions(c)
  const [page, setPage] = useState(1)
  const activity = useQuery(contactActivityQuery(c.id, page))
  const buyer = c.buyer
  const live = buyer !== null && !buyer.archivedAt
  const canEdit = live && buyer.can.edit
  const seesKyc = buyer !== null && can(access.permissions, 'compliance', 'view')
  const canOpenVendor = canView(access, navItem('vendors'))
  const applied = useQuery({
    ...forBuyerQuery(c.id),
    enabled: buyer !== null && access.features.has('sales.applications'),
  }).data?.items
  const navigate = useNavigate()
  const startSale = () =>
    void navigate({
      to: '/sales/subscriptions/{-$subscriptionId}',
      params: { subscriptionId: undefined },
      search: (prev) => ({ entity: prev.entity, project: prev.project, sheet: 'new', buyer: c.id }),
    })
  return (
    <>
      <ContactHeader
        contact={c}
        onEdit={canEdit ? () => open('edit') : null}
        onArchive={live && buyer.can.archive ? () => void actions.archive() : null}
        onRestore={buyer?.archivedAt && buyer.can.restore ? () => void actions.restore() : null}
        onAddBuyer={c.can.addBuyerRole ? () => open('add-role') : null}
        onStart={live && can(access.permissions, 'sales', 'create') ? startSale : null}
        busy={actions.busy}
        onIntent={preloadBuyerSheet}
      />
      {/* Phones read KYC, Details, Relationships, then Activity; from 1024 px the side column
          holds Details and Relationships beside KYC and Activity. */}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
        <div className="contents min-w-0 flex-col gap-4 lg:flex">
          {seesKyc && (
            <div className="min-w-0 max-lg:order-1">
              <KycSection contact={c} sheet={sheet} open={open} close={close} />
            </div>
          )}
          <div className="min-w-0 max-lg:order-4">
            <ActivityCard
              id="contact-activity"
              query={activity}
              page={page}
              pageSize={CONTACT_ACTIVITY_PAGE_SIZE}
              onPage={setPage}
            />
          </div>
        </div>
        <div className="contents min-w-0 flex-col gap-4 lg:flex">
          <div className="min-w-0 max-lg:order-2">
            <ContactDetails contact={c} />
          </div>
          <div className="min-w-0 max-lg:order-3">
            <Relationships contact={c} canOpenVendor={canOpenVendor} />
          </div>
          {applied && applied.length > 0 && (
            <div className="min-w-0 max-lg:order-3">
              <Suspense fallback={null}>
                <ApplicationCard items={applied} />
              </Suspense>
            </div>
          )}
        </div>
      </div>
      <LazyBuyerSheet
        open={(canEdit && sheet === 'edit') || (c.can.addBuyerRole && sheet === 'add-role')}
        mode={sheet === 'add-role' ? 'add-role' : 'edit'}
        contact={c}
        onClose={close}
      />
    </>
  )
}
