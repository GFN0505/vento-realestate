import { useQueryClient } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import type { ParcelDetail } from '@vento/shared'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { type RefObject, useState } from 'react'
import { clearFirstText } from '../encumbrance-words'
import { ParcelReadOnlyBanner } from '../parcel-read-only'
import { preloadParcelSheet } from '../parcel-sheet-lazy'
import { boundaryQuery, mapSetupQuery } from '../parcels-queries'
import { preloadBoundarySheet, preloadBoundaryTab } from './boundary-lazy'
import { DETAIL_COPY } from './detail-words'
import { preloadPreview } from './document-preview-lazy'
import { EncumbranceBanner } from './encumbrance-banner'
import { parcelAbilities } from './parcel-abilities'
import { LazyRemoveVersion, preloadParcelActions } from './parcel-actions-lazy'
import { ParcelContent } from './parcel-content'
import { ParcelHeader } from './parcel-header'
import { ParcelPhoneActions } from './parcel-phone-actions'
import { archiveParcel, restoreParcel } from './parcel-restore'
import type { RemoveTarget } from './remove-version-dialog'
import { TitleTracker } from './title-tracker'
import type { useDocumentLink } from './use-document-link'
import { archiveBlockedBy, useEncumbranceActions } from './use-encumbrance-actions'
import type { ParcelAddress } from './use-parcel-address'
import { useStartProject } from './use-start-project'

const route = getRouteApi('/_app/_shell/land/$parcelId')

type LoadedProps = {
  parcel: ParcelDetail
  address: ParcelAddress
  link: ReturnType<typeof useDocumentLink>
  previewTrigger: RefObject<HTMLElement | null>
}

/**
 * A loaded parcel: read-only line, header, the encumbrance banner, the title tracker, then the
 * tabs; the phone action bar and the remove dialog.
 */
export function LoadedParcel({ parcel, address, link, previewTrigger }: LoadedProps) {
  const search = route.useSearch()
  const queryClient = useQueryClient()
  const phone = useMediaQuery(PHONE_QUERY)
  const [removing, setRemoving] = useState<RemoveTarget | null>(null)
  const [restoring, setRestoring] = useState(false)
  const abilities = parcelAbilities(parcel)
  const encumbrances = useEncumbranceActions(abilities, address)
  const holding = archiveBlockedBy(parcel)
  const current = parcel.currentStage
  const startProject = useStartProject(parcel)
  const updateCurrent = () => address.openSheet('stage', { stage: current?.type })
  const upload = (doc?: string) => address.openSheet('upload', { doc })
  // The tab's map and data, and (for editors) the sheet's code, start on hover or focus.
  const boundaryIntent = () => {
    preloadBoundaryTab()
    void queryClient.prefetchQuery(boundaryQuery(parcel.id))
    void queryClient.prefetchQuery(mapSetupQuery())
    if (abilities.editBoundary) preloadBoundarySheet()
  }
  const editBoundary = abilities.editBoundary
    ? () => {
        preloadBoundarySheet()
        address.openSheet('boundary')
      }
    : null

  return (
    <>
      <ParcelReadOnlyBanner parcel={parcel} />
      <ParcelHeader
        parcel={parcel}
        abilities={abilities}
        onUpdateStage={updateCurrent}
        onRestore={() => {
          setRestoring(true)
          void restoreParcel(queryClient, parcel.id).finally(() => setRestoring(false))
        }}
        restoring={restoring}
        onIntent={preloadParcelActions}
        menu={{
          upload: abilities.upload ? () => upload() : null,
          editParcel: abilities.editParcel
            ? () => {
                preloadParcelSheet()
                address.openSheet('edit')
              }
            : null,
          editStages: abilities.editStages ? () => address.openSheet('stages') : null,
          addEncumbrance: encumbrances.onAdd,
          boundary: editBoundary && {
            label: parcel.boundary ? DETAIL_COPY.editBoundary : DETAIL_COPY.addBoundary,
            run: editBoundary,
          },
          startProject,
          archive: abilities.archive ? () => void archiveParcel(queryClient, parcel.id) : null,
          archiveBlocked: holding ? clearFirstText(holding.type) : null,
        }}
      />
      <EncumbranceBanner
        parcel={parcel}
        onClear={encumbrances.clear}
        onShowAll={() => address.tab('encumbrances')}
        onIntent={encumbrances.onIntent}
        tabOpen={search.tab === 'encumbrances'}
      />
      <TitleTracker
        parcel={parcel}
        onStage={abilities.updateStage ? (stage) => address.openSheet('stage', { stage }) : null}
        onEditStages={abilities.editStages ? () => address.openSheet('stages') : null}
        onIntent={preloadParcelActions}
      />
      <ParcelContent
        parcel={parcel}
        abilities={abilities}
        tab={search.tab ?? 'documents'}
        activityPage={search.page ?? 1}
        onTab={address.tab}
        onActivityPage={address.activityPage}
        encumbrances={encumbrances}
        boundary={{ onEdit: editBoundary, onIntent: boundaryIntent }}
        handlers={{
          preview: (versionId) => {
            if (phone) return void link.openInTab(versionId)
            previewTrigger.current =
              document.activeElement instanceof HTMLElement ? document.activeElement : null
            address.openPreview(versionId)
          },
          download: (versionId) => void link.download(versionId),
          busy: link.busy,
        }}
        onUpload={upload}
        onRemove={(document, version) => {
          preloadParcelActions()
          setRemoving({ document, version })
        }}
        onIntent={() => {
          preloadParcelActions()
          if (!phone) preloadPreview()
        }}
      />
      {phone && (
        <ParcelPhoneActions
          parcel={parcel}
          abilities={abilities}
          onUpload={() => upload()}
          onUpdateStage={updateCurrent}
        />
      )}
      <LazyRemoveVersion parcelId={parcel.id} target={removing} onClose={() => setRemoving(null)} />
    </>
  )
}
