import { MapPinIcon } from 'lucide-react'
import { clockTime } from '../chip/queue-words'
import { coordinatesText, type LocationStatus } from '../location/use-location'
import type { Fix } from '../photos/prepare'
import { ChoiceChips } from './choice-chips'

type Props = {
  areas: readonly { id: string; name: string }[]
  value: string
  onChange: (areaId: string) => void
  location: { status: LocationStatus; fix: Fix | null }
}

/** "Location · 6.4698° N, 3.5852° E · 08:14", shown before saving (decision 0032). */
export function locationLine(location: Props['location']): string {
  if (location.fix)
    return `Location · ${coordinatesText(location.fix)} · ${clockTime(location.fix.at)}`
  return location.status === 'locating' ? 'Finding your location…' : 'Location not available'
}

/** Where: the project's areas plus Site-wide, and the phone's location under them. */
export function WhereField({ areas, value, onChange, location }: Props) {
  const choices = [
    ...areas.map((a) => ({ value: a.id, label: a.name })),
    { value: '', label: 'Site-wide' },
  ]
  return (
    <div className="flex flex-col gap-2">
      <ChoiceChips legend="Where" choices={choices} value={value} onChange={onChange} />
      <p
        className="flex items-center gap-1.5 text-muted-foreground text-xs tabular-nums"
        aria-live="polite"
      >
        <MapPinIcon aria-hidden className="size-3.5 shrink-0" />
        {locationLine(location)}
      </p>
    </div>
  )
}
