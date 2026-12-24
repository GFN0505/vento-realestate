import { Link } from '@tanstack/react-router'
import {
  PARCEL_STATUS_LABELS,
  type ParcelMapFeature,
  TITLE_STAGE_STATUS_LABELS,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { buttonVariants } from '@vento/ui/ui/button'
import { type ReactNode, useId } from 'react'
import { hectaresText, stageLabel } from './land-words'
import { featureTone } from './map/map-colours'
import { LEGEND, MAP_COPY } from './map/map-words'
import type { ParcelsSearch } from './parcels-search'

type Props = {
  features: readonly ParcelMapFeature[]
  selected: ParcelMapFeature | null
  search: ParcelsSearch
  onPick: (id: string) => void
  /** Phones: the bottom card over the map, so it stays short. */
  compact: boolean
}

/** The name alone, so it fits a phone (U14); the reference only to tell two of a name apart. */
function optionLabel(f: ParcelMapFeature, all: readonly ParcelMapFeature[]): string {
  const twin = all.some((o) => o.id !== f.id && o.name === f.name)
  return twin ? `${f.name} · ${f.reference}` : f.name
}

const toneLabel = (f: ParcelMapFeature) =>
  LEGEND.find((l) => l.tone === featureTone(f))?.label ?? PARCEL_STATUS_LABELS[f.status]

const stageText = (f: ParcelMapFeature) =>
  f.currentStage
    ? `${stageLabel(f.currentStage.type)} · ${TITLE_STAGE_STATUS_LABELS[f.currentStage.status]}`
    : 'All stages granted'

function encumbranceText(f: ParcelMapFeature) {
  if (f.encumbrance.blocked) return { text: 'Blocking sales', className: 'text-status-rose-fg' }
  if (f.encumbrance.encumbered)
    return { text: 'Sales not blocked', className: 'text-status-amber-fg' }
  return { text: 'None', className: 'text-muted-foreground' }
}

const TONE_TEXT = {
  emerald: 'text-status-emerald-fg',
  blue: 'text-status-blue-fg',
  rose: 'text-status-rose-fg',
  slate: 'text-status-slate-fg',
} as const

/** The keyboard and screen-reader route to every parcel on the map (polygons can't be focused). */
function Picker({ features, selected, onPick, hideLabel }: Props & { hideLabel: boolean }) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <label htmlFor={`${id}-pick`} className={cn('font-semibold text-sm', hideLabel && 'sr-only')}>
        {MAP_COPY.picker}
      </label>
      <NativeSelect
        id={`${id}-pick`}
        name="parcel"
        value={selected?.id ?? ''}
        onChange={(e) => e.target.value && onPick(e.target.value)}
      >
        <option value="" disabled>
          {MAP_COPY.pickerNone}
        </option>
        {features.map((f) => (
          <option key={f.id} value={f.id}>
            {optionLabel(f, features)}
          </option>
        ))}
      </NativeSelect>
    </div>
  )
}

function OpenParcel({ id, entity, short }: { id: string; entity?: string; short: boolean }) {
  return (
    <Link
      to="/land/$parcelId"
      params={{ parcelId: id }}
      search={{ entity }}
      preload="intent"
      aria-label={short ? MAP_COPY.openParcel : undefined}
      className={cn(buttonVariants(), short ? 'h-12 shrink-0' : 'max-md:h-11')}
    >
      {short ? 'Open' : MAP_COPY.openParcel}
    </Link>
  )
}

/**
 * Selected parcel (board LandTitle's side panel, without Valuation): its facts in words, so the
 * map's colour is never alone, and **Open parcel**. On phones a short card over the map (UI
 * review U1): the picker and Open on one row, then one line of facts led by the status.
 */
export function SelectedParcel(props: Props) {
  const { selected, search, compact } = props
  const encumbrance = selected ? encumbranceText(selected) : null
  if (compact) {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-end gap-2">
          <Picker {...props} hideLabel />
          {selected && <OpenParcel id={selected.id} entity={search.entity} short />}
        </div>
        {selected && encumbrance && (
          <p aria-live="polite" className="text-[13px] text-muted-foreground tabular-nums">
            <span className={cn('font-semibold', TONE_TEXT[featureTone(selected)])}>
              {toneLabel(selected)}
            </span>{' '}
            · {hectaresText(selected.sizeSqm)} · {stageText(selected)} ·{' '}
            <span className={encumbrance.className}>
              {encumbrance.text === 'None' ? 'No encumbrance' : encumbrance.text}
            </span>
          </p>
        )}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <span className="font-semibold text-[11px] text-muted-foreground uppercase tracking-wide">
        {MAP_COPY.selected}
      </span>
      <Picker {...props} hideLabel={false} />
      <div aria-live="polite" className="flex flex-col gap-3">
        {selected && encumbrance ? (
          <>
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-heading font-semibold text-base">{selected.name}</span>
                <StatusBadge tone={featureTone(selected)}>{toneLabel(selected)}</StatusBadge>
              </div>
              <span className="text-[13px] text-muted-foreground">
                {selected.area && selected.area !== selected.lga
                  ? `${selected.area}, ${selected.lga} LGA`
                  : `${selected.lga} LGA`}
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
              <Fact label={MAP_COPY.size}>{hectaresText(selected.sizeSqm)}</Fact>
              <Fact label={MAP_COPY.stage}>{stageText(selected)}</Fact>
              <Fact label={MAP_COPY.encumbrance} className={encumbrance.className}>
                {encumbrance.text}
              </Fact>
            </dl>
            <OpenParcel id={selected.id} entity={search.entity} short={false} />
          </>
        ) : (
          <p className="text-[13px] text-muted-foreground">{MAP_COPY.pickHint}</p>
        )}
      </div>
    </div>
  )
}

function Fact({
  label,
  className,
  children,
}: {
  label: string
  className?: string
  children: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn('font-semibold text-[13px] tabular-nums', className)}>{children}</dd>
    </div>
  )
}
