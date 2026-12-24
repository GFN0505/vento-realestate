import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { ListIcon, MapIcon } from 'lucide-react'
import { preloadMapView } from './parcels-map-view-lazy'

type Props = {
  map: boolean
  onView: (map: boolean) => void
}

/** List | Map (board LandTitle), held in the address (`?view=map`); the map's code loads on hover. */
export function ParcelsViewToggle({ map, onView }: Props) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset needs a visible legend; a labelled group reads the same and needs none.
    <div role="group" aria-label="View" className="flex gap-1 rounded-[10px] bg-muted p-1">
      {[false, true].map((isMap) => {
        const on = isMap === map
        return (
          <button
            key={String(isMap)}
            type="button"
            aria-pressed={on}
            onClick={() => !on && onView(isMap)}
            onPointerEnter={isMap ? preloadMapView : undefined}
            onFocus={isMap ? preloadMapView : undefined}
            className={cn(
              'flex min-h-11 items-center justify-center rounded-lg px-3.5 font-semibold text-[13px] outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8',
              on
                ? 'cursor-default bg-card text-foreground shadow-sm'
                : 'text-foreground/80 hover:bg-card/60 hover:text-foreground',
            )}
          >
            {isMap ? 'Map' : 'List'}
          </button>
        )
      })}
    </div>
  )
}

/** Phones (board LandTitleMobile): one button beside Add parcel in the sticky bar. */
export function ParcelsViewButton({ map, onView, className }: Props & { className?: string }) {
  const Icon = map ? ListIcon : MapIcon
  return (
    <Button
      variant="outline"
      onClick={() => onView(!map)}
      onPointerEnter={map ? undefined : preloadMapView}
      className={cn('h-11 bg-card shadow-lg', className)}
    >
      <Icon aria-hidden />
      {map ? 'List' : 'Map'}
    </Button>
  )
}
