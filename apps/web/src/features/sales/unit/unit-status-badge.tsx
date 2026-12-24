import type { UnitStatus } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { LOOK_TONE, statusWords, unitLook } from '../units/unit-words'

/** The unit's status as a badge: available carries the brand outline, not a status colour. */
export function UnitStatusBadge({ unit }: { unit: { status: UnitStatus; blocked: boolean } }) {
  const tone = LOOK_TONE[unitLook(unit.status, unit.blocked)]
  const words = statusWords(unit.status, unit.blocked)
  if (tone) return <StatusBadge tone={tone}>{words}</StatusBadge>
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-brand bg-selected px-2 py-0.5 font-semibold text-[11px] text-selected-foreground leading-4">
      <span aria-hidden className="size-1.5 rounded-full bg-brand" />
      {words}
    </span>
  )
}
