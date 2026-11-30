import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import type { ParcelDetail } from '@vento/shared'
import { ArrowLeftIcon } from 'lucide-react'
import { useRef } from 'react'
import { usePageTitle } from '@/features/shell/use-page-title'
import { LAND_TITLE } from '../land-words'
import { LazyParcelSheet } from '../parcel-sheet-lazy'
import { parcelQuery } from '../parcels-queries'
import { LazyBoundarySheet } from './boundary-lazy'
import { LazyDocumentPreview } from './document-preview-lazy'
import { LazyEncumbranceSheets } from './encumbrance-sheet-lazy'
import { LoadedParcel } from './loaded-parcel'
import { type ParcelAbilities, parcelAbilities } from './parcel-abilities'
import { LazyParcelActions } from './parcel-actions-lazy'
import type { ParcelSearch } from './parcel-search'
import { ParcelLoadError, ParcelSkeleton } from './parcel-states'
import { useDocumentLink } from './use-document-link'
import { allowedEncumbranceSheets } from './use-encumbrance-actions'
import { type ParcelAddress, useParcelAddress } from './use-parcel-address'
import { usePreviewVersion } from './use-preview-version'

const route = getRouteApi('/_app/_shell/land/$parcelId')

/**
 * A parcel (boards ParcelDetail, ParcelDetailMobile; detail archetype): header with its facts
 * and status, the title stage tracker, then documents beside the activity. Every sheet and the
 * preview are in the address, so Back closes them and a link opens the same view.
 */
export function ParcelPage() {
  const { parcelId } = route.useParams()
  const search = route.useSearch()
  const address = useParcelAddress()
  const query = useQuery(parcelQuery(parcelId))
  const parcel = query.data
  usePageTitle(parcel?.name ?? 'Parcel', { module: 'land', recent: parcel !== undefined })
  const preview = usePreviewVersion(parcel, search.preview)
  const link = useDocumentLink(parcelId)
  // The Preview button that opened the preview, so closing it lands there again.
  const previewTrigger = useRef<HTMLElement | null>(null)

  return (
    <div className="flex flex-col gap-5 pb-24 md:pb-0">
      <Link
        to="/land"
        search={(prev) => ({ entity: (prev as { entity?: string }).entity })}
        preload="intent"
        className="inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        {LAND_TITLE}
      </Link>
      {query.isError && !parcel ? (
        <ParcelLoadError
          error={query.error}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      ) : !parcel ? (
        <ParcelSkeleton />
      ) : (
        <LoadedParcel
          parcel={parcel}
          address={address}
          link={link}
          previewTrigger={previewTrigger}
        />
      )}
      <LazyParcelSheet
        open={search.sheet === 'edit' && parcel !== undefined}
        parcel={parcel ?? null}
        onClose={address.closeSheet}
      />
      {parcel && (
        <ParcelSheets
          parcel={parcel}
          search={search}
          abilities={parcelAbilities(parcel)}
          address={address}
        />
      )}
      <LazyDocumentPreview
        version={preview}
        onClose={address.closePreview}
        onDownload={link.download}
        onOpenInTab={(id) => void link.openInTab(id)}
        returnFocus={() => previewTrigger.current}
      />
    </div>
  )
}

/** The parcel's lazy sheets: title stages and uploads, the encumbrance ones, and the boundary. */
function ParcelSheets({
  parcel,
  search,
  abilities,
  address,
}: {
  parcel: ParcelDetail
  search: ParcelSearch
  abilities: ParcelAbilities
  address: ParcelAddress
}) {
  return (
    <>
      <LazyEncumbranceSheets
        parcel={parcel}
        sheet={search.sheet}
        encumbranceId={search.enc}
        allowed={allowedEncumbranceSheets(abilities)}
        onClose={address.closeSheet}
      />
      <LazyParcelActions
        parcel={parcel}
        sheet={search.sheet}
        stage={search.stage}
        documentId={search.doc}
        allowed={{
          stage: abilities.updateStage,
          stages: abilities.editStages,
          upload: abilities.upload,
        }}
        onStage={address.switchStage}
        onClose={address.closeSheet}
      />
      <LazyBoundarySheet
        open={search.sheet === 'boundary'}
        parcel={parcel}
        allowed={abilities.editBoundary}
        onClose={address.closeSheet}
      />
    </>
  )
}
