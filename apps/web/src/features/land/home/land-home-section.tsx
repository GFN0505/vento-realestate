import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { FileUpIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { landHomeQuery } from '@/features/land/parcels-queries'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { HomeQueue, HomeQueueSkeleton } from '@/features/shell/home-queue'
import { todayInLagos } from '@/lib/format'
import { useOverlayHistory } from '@/lib/overlay-history'
import { can } from '@/lib/permissions'
import { cn } from '@/lib/utils'
import { EncumbrancesPanel, EncumbrancesSkeleton } from './encumbrances-panel'
import { ExecutiveLandQueue } from './executive-land-queue'
import { LandHomeError } from './land-home-error'
import { isExecutiveLand } from './land-home-role'
import { LAND_HOME_COPY } from './land-home-words'
import { landQueueRows } from './land-queue'
import { TitlePipelinePanel, TitlePipelineSkeleton } from './title-pipeline-panel'
import { LazyUploadDocumentSheet, preloadUploadDocument } from './upload-document-lazy'
import { useHomeEntityId } from './use-home-entity'

const route = getRouteApi('/_app/_shell/')

/**
 * Home's Land & title section, picked by role: owners and admins get blocked parcels in *Needs
 * attention* (board ExecutiveHome; the full width while it's the only panel in its row, the
 * queue's column once other modules add theirs); Land & legal gets its queue and panels.
 */
export function LandHomeSection() {
  const { roleKey } = useEffectiveAccess()
  if (!isExecutiveLand(roleKey)) return <LandLegalSection />
  return <ExecutiveLandQueue />
}

/**
 * The Land & legal home's work (board HomeLand, HomeLandMobile): the queue with Encumbrances
 * under it (the claims are work too), the Title pipeline beside them, and on phones a sticky
 * **Upload document**. Without edit there's no queue: the two panels sit side by side. Follows
 * the top bar's company, like the tiles above it.
 */
function LandLegalSection() {
  const entityId = useHomeEntityId()
  const { permissions } = useEffectiveAccess()
  const canEdit = can(permissions, 'land', 'edit')
  const canUpload = can(permissions, 'land', 'create')
  const home = useQuery(landHomeQuery(entityId))
  const sheet = route.useSearch({ select: (s) => s.sheet })
  const navigate = route.useNavigate()
  const data = home.data
  const today = todayInLagos()

  const overlay = useOverlayHistory()
  const setSheet = (open: boolean) => {
    const go = () =>
      navigate({
        search: (prev) => ({ ...prev, sheet: open ? 'upload' : undefined }),
        replace: !open,
      })
    if (open) overlay.opened(go())
    else overlay.close(() => void go())
  }

  const pipeline = data ? (
    <TitlePipelinePanel
      pipeline={data.pipeline}
      titledCount={data.titledCount}
      hasParcels={data.hasParcels}
    />
  ) : (
    <TitlePipelineSkeleton />
  )
  const encumbrances = data ? (
    <EncumbrancesPanel encumbrances={data.encumbrances} today={today} />
  ) : (
    <EncumbrancesSkeleton />
  )

  return (
    <>
      {home.isError && !data ? (
        <LandHomeError
          message={LAND_HOME_COPY.loadError}
          onRetry={() => void home.refetch()}
          retrying={home.isFetching}
        />
      ) : (
        <div
          className={cn(
            'grid items-start gap-5',
            canEdit ? 'lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]' : 'lg:grid-cols-2',
          )}
        >
          {canEdit ? (
            <div className="flex min-w-0 flex-col gap-5">
              {data ? (
                <HomeQueue
                  items={landQueueRows(data.queue, today)}
                  renderLink={(row, props) => (
                    <Link
                      to="/land/$parcelId"
                      params={{ parcelId: row.parcelId }}
                      search={
                        'stage' in row.open
                          ? { sheet: 'stage', stage: row.open.stage }
                          : { tab: row.open.tab }
                      }
                      preload="intent"
                      {...props}
                    />
                  )}
                />
              ) : (
                <HomeQueueSkeleton />
              )}
              {encumbrances}
            </div>
          ) : (
            encumbrances
          )}
          {pipeline}
        </div>
      )}
      {canUpload && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 px-4 pb-2 md:hidden">
          <Button
            onPointerDown={preloadUploadDocument}
            onFocus={preloadUploadDocument}
            onClick={() => setSheet(true)}
            className="h-11 w-full shadow-lg"
          >
            <FileUpIcon aria-hidden />
            {LAND_HOME_COPY.uploadDocument}
          </Button>
        </div>
      )}
      <LazyUploadDocumentSheet
        open={canUpload && sheet === 'upload'}
        onClose={() => setSheet(false)}
        entityId={entityId}
      />
    </>
  )
}
