import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { Button } from '@vento/ui/ui/button'
import { PencilIcon, PlusIcon, UploadIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { ENCUMBRANCE_COPY } from '../encumbrance-words'
import { LazyBoundaryTab } from './boundary-lazy'
import { DETAIL_COPY } from './detail-words'
import { DocumentVault, type VaultProps } from './document-vault'
import type { CardActions } from './encumbrance-card'
import { EncumbrancesTab } from './encumbrances-tab'
import { ParcelActivity } from './parcel-activity'
import type { ParcelTab } from './parcel-search'
import { ParcelTabList } from './parcel-tab-list'

/** From here the activity sits beside the documents (board ParcelDetail); below, it's a tab. */
const WIDE_QUERY = '(min-width: 1024px)'

type Props = VaultProps & {
  tab: ParcelTab
  activityPage: number
  onTab: (tab: ParcelTab) => void
  onActivityPage: (page: number) => void
  encumbrances: CardActions & { onAdd: (() => void) | null }
  /** Edit (or Add) boundary, null when the viewer can't; `onIntent` loads the tab's and sheet's code. */
  boundary: { onEdit: (() => void) | null; onIntent: () => void }
}

/**
 * Documents, Encumbrances, Boundary and Activity, the tab held in the address
 * (`?tab=boundary`). Wide screens put the activity beside the card (detail archetype), so the
 * card has three tabs and the open tab's action on the right; narrower ones have all four.
 */
export function ParcelContent({
  tab,
  activityPage,
  onTab,
  onActivityPage,
  encumbrances,
  boundary,
  ...vault
}: Props) {
  const wide = useMediaQuery(WIDE_QUERY)
  const card = useOpenedOnBoundary(tab)
  const { parcel } = vault
  const docCount = parcel.documents.filter((d) => d.latest).length
  const encCount = parcel.encumbrances.filter((e) => e.status === 'active').length
  const tabs: readonly ParcelTab[] = wide
    ? ['documents', 'encumbrances', 'boundary']
    : ['documents', 'encumbrances', 'boundary', 'activity']
  const showing: ParcelTab = tabs.includes(tab) ? tab : 'documents'
  const label = (t: ParcelTab) =>
    t === 'documents'
      ? `${DETAIL_COPY.documents} · ${docCount}`
      : t === 'encumbrances'
        ? encCount > 0
          ? `${ENCUMBRANCE_COPY.tab} · ${encCount}`
          : ENCUMBRANCE_COPY.tab
        : t === 'boundary'
          ? DETAIL_COPY.boundary
          : DETAIL_COPY.activity

  const action = !wide
    ? null
    : showing === 'documents'
      ? vault.abilities.upload &&
        docCount > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => vault.onUpload()}
            onPointerEnter={vault.onIntent}
            className="text-link hover:text-link-hover"
          >
            <UploadIcon aria-hidden />
            {DETAIL_COPY.uploadDocument}
          </Button>
        )
      : showing === 'boundary'
        ? boundary.onEdit &&
          parcel.boundary && (
            <Button
              variant="ghost"
              size="sm"
              onClick={boundary.onEdit}
              onPointerEnter={boundary.onIntent}
              className="text-link hover:text-link-hover"
            >
              <PencilIcon aria-hidden />
              {DETAIL_COPY.editBoundary}
            </Button>
          )
        : encumbrances.onAdd &&
          parcel.encumbrances.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={encumbrances.onAdd}
              onPointerEnter={encumbrances.onIntent}
              className="text-link hover:text-link-hover"
            >
              <PlusIcon aria-hidden />
              {ENCUMBRANCE_COPY.add}
            </Button>
          )

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
      <section ref={card} className="min-w-0 overflow-hidden rounded-[10px] border bg-card">
        <div className="flex items-center justify-between gap-3 border-b pr-3 pl-3 lg:pl-4">
          <ParcelTabList
            tabs={tabs}
            current={showing}
            label={label}
            onTab={onTab}
            onIntent={(t) => t === 'boundary' && boundary.onIntent()}
          />
          {action}
        </div>
        <div id="parcel-tab-panel" role="tabpanel" aria-labelledby={`parcel-tab-${showing}`}>
          {showing === 'documents' ? (
            <DocumentVault {...vault} />
          ) : showing === 'boundary' ? (
            <LazyBoundaryTab
              parcel={parcel}
              onEdit={boundary.onEdit}
              onIntent={boundary.onIntent}
              actionBelow={!wide}
            />
          ) : showing === 'encumbrances' ? (
            <EncumbrancesTab
              parcel={parcel}
              handlers={vault.handlers}
              actions={encumbrances}
              onAdd={encumbrances.onAdd}
              addBelow={!wide}
            />
          ) : (
            <div className="px-4 py-4">
              <ParcelActivity
                parcelId={parcel.id}
                page={activityPage}
                onPage={onActivityPage}
                landingId="parcel-tab-activity"
              />
            </div>
          )}
        </div>
      </section>
      {wide && (
        <aside
          aria-labelledby="parcel-activity-heading"
          className="min-w-0 rounded-[10px] border bg-card px-5 py-4"
        >
          {/* Focusable from script only: an Ask link lands here (`useActivityLanding`). */}
          <h2
            id="parcel-activity-heading"
            tabIndex={-1}
            className="mb-3.5 scroll-mt-[calc(var(--topbar-height)+1rem)] w-fit rounded-sm outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring font-heading font-semibold text-[15px]"
          >
            {DETAIL_COPY.activity}
          </h2>
          <ParcelActivity
            parcelId={parcel.id}
            page={activityPage}
            onPage={onActivityPage}
            landingId="parcel-activity-heading"
          />
        </aside>
      )}
    </div>
  )
}

/**
 * A phone opened straight at `?tab=boundary` (a shared link, Back) lands on the tab, not on the
 * header and tracker above it (UI review U9). Only on arrival, never when switching tabs.
 */
function useOpenedOnBoundary(tab: ParcelTab) {
  const card = useRef<HTMLElement>(null)
  const phone = useMediaQuery(PHONE_QUERY)
  const arrived = useRef(tab)
  useEffect(() => {
    if (!phone || arrived.current !== 'boundary') return
    arrived.current = 'documents'
    card.current?.scrollIntoView({ block: 'start' })
  }, [phone])
  return card
}
