import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { VendorDetail } from '@vento/shared'
import { ArrowLeftIcon } from 'lucide-react'
import { vendorTaxQuery } from '@/features/finance/bills/bills-queries'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { useOverlayHistory } from '@/lib/overlay-history'
import { can } from '@/lib/permissions'
import { ExpiryBanner } from './expiry-banner'
import { RegistrationCard } from './registration-card'
import { Scorecard } from './scorecard'
import { useVendorActions } from './use-vendor-actions'
import { VendorDetails, VendorPurchaseOrders } from './vendor-details'
import { VendorHeader } from './vendor-header'
import {
  LazyRegistrationSheet,
  LazyRemoveRegistration,
  LazyVendorSheet,
  LazyVendorTaxSheet,
  preloadRegistrationSheet,
  preloadVendorSheet,
} from './vendor-sheets-lazy'
import { VendorLoadError, VendorSkeleton } from './vendor-states'
import { VendorTaxCard } from './vendor-tax-card'
import { VENDORS_COPY } from './vendor-words'
import { vendorQuery } from './vendors-queries'
import { vendorsRoute } from './vendors-route'
import type { VendorsSearch } from './vendors-search'

/**
 * A vendor or contractor (boards ContractorProfile, ContractorProfileMobile; detail archetype):
 * header with its facts, the expiry banner, then Registration and Scorecard beside Details and
 * Purchase orders. Sheets and the remove dialog live in the address, so Back closes them.
 */
export function VendorPage({ vendorId }: { vendorId: string }) {
  const search = vendorsRoute.useSearch()
  const navigate = vendorsRoute.useNavigate()
  const overlay = useOverlayHistory()
  const query = useQuery(vendorQuery(vendorId))
  const vendor = query.data
  usePageTitle(vendor?.name ?? 'Vendor', { module: 'projects', recent: vendor !== undefined })

  const open = (patch: VendorsSearch) => overlay.opened(navigate({ search: patch }))
  const close = () => overlay.close(() => void navigate({ search: {}, replace: true }))

  return (
    <div className="flex flex-col gap-5 pb-24 md:pb-0">
      <Link
        to="/vendors/{-$vendorId}"
        params={{ vendorId: undefined }}
        preload="intent"
        className="inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        {VENDORS_COPY.title}
      </Link>
      {query.isError && !vendor ? (
        <VendorLoadError
          error={query.error}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      ) : !vendor ? (
        <VendorSkeleton />
      ) : (
        <LoadedVendor vendor={vendor} search={search} open={open} close={close} />
      )}
    </div>
  )
}

type LoadedProps = {
  vendor: VendorDetail
  search: VendorsSearch
  open: (patch: VendorsSearch) => void
  close: () => void
}

/**
 * Who sees what (owner decisions): everyone with Projects reads the profile and its
 * certificates; changing the vendor, its registrations or uploading a certificate needs access
 * to every company and project (`can.edit`), archiving needs `can.archive`. The server refuses
 * the same.
 */
function LoadedVendor({ vendor, search, open, close }: LoadedProps) {
  const actions = useVendorActions(vendor)
  const access = useEffectiveAccess()
  const canDraft = can(access.permissions, 'projects', 'create')
  const live = !vendor.archivedAt
  // Tax details are Finance's (slice 8): only with bills on and Finance view; edits need Finance edit.
  const taxShown =
    access.features.has('finance.vendor_bills') && can(access.permissions, 'finance', 'view')
  const taxEdit = taxShown && live && can(access.permissions, 'finance', 'edit')
  const tax = useQuery({ ...vendorTaxQuery(vendor.id), enabled: taxShown })
  const canEdit = vendor.can.edit && live
  const canArchive = vendor.can.archive
  const addRegistration = canEdit ? () => open({ sheet: 'registration' }) : null
  // The banner's Add renewed certificate is the page's main action while it shows.
  const banner = live && vendor.registration !== null && vendor.registration.state !== 'valid'
  return (
    <>
      <VendorHeader
        vendor={vendor}
        onEdit={canEdit ? () => open({ sheet: 'edit' }) : null}
        onArchive={canArchive && live ? () => void actions.archive() : null}
        onRestore={canArchive && !live ? () => void actions.restore() : null}
        newPo={live && canDraft}
        busy={actions.busy}
        onIntent={preloadVendorSheet}
      />
      <ExpiryBanner
        vendor={vendor}
        onRenew={canEdit ? (renew) => open({ sheet: 'registration', renew }) : null}
        onIntent={preloadRegistrationSheet}
      />
      {/* Phones and tablets read Registration, Details, Scorecard, Purchase orders (the
          columns' wrappers step aside below lg so the cards can take that order). */}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
        <div className="contents min-w-0 flex-col gap-4 lg:flex">
          <div className="max-lg:order-1">
            <RegistrationCard
              vendor={vendor}
              onAdd={addRegistration}
              quietAdd={banner}
              onRemove={canEdit ? (remove) => open({ remove }) : null}
              onView={(id) => void actions.view(id)}
              onDownload={(id) => void actions.download(id)}
              busy={actions.busy}
              onIntent={preloadRegistrationSheet}
            />
          </div>
          <div className="max-lg:order-3">
            <Scorecard scorecard={vendor.scorecard} />
          </div>
        </div>
        <div className="contents min-w-0 flex-col gap-4 lg:flex">
          <div className="max-lg:order-2">
            <VendorDetails vendor={vendor} onAdd={canEdit ? () => open({ sheet: 'edit' }) : null} />
          </div>
          {taxShown && (
            <div className="max-lg:order-2">
              <VendorTaxCard
                vendorId={vendor.id}
                onEdit={taxEdit ? () => open({ sheet: 'tax' }) : null}
              />
            </div>
          )}
          <div className="max-lg:order-4">
            <VendorPurchaseOrders vendor={vendor} />
          </div>
        </div>
      </div>
      <LazyVendorSheet open={canEdit && search.sheet === 'edit'} vendor={vendor} onClose={close} />
      <LazyRegistrationSheet
        open={canEdit && search.sheet === 'registration'}
        vendor={vendor}
        renewId={search.renew}
        onClose={close}
      />
      <LazyVendorTaxSheet
        open={taxEdit && search.sheet === 'tax'}
        details={tax.data ?? null}
        onClose={close}
      />
      <LazyRemoveRegistration
        vendor={vendor}
        registrationId={canEdit ? search.remove : undefined}
        onClose={close}
      />
    </>
  )
}
