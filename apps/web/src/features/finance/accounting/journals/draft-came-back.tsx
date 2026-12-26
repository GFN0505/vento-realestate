import type { DraftRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cameBackText } from './manual/journal-words'

/*
 * A draft whose last request ended without posting (Finance slice 5): *Sent back*, *Expired* or
 * *Out of date* (amber: it needs the drafter again), or a quiet *Cancelled* (the drafter's own
 * doing), with who and why on one line. The words are the sheet's (`cameBackText`).
 */

type CameBack = NonNullable<DraftRow['cameBack']>

export function CameBackBadge({ cameBack }: { cameBack: CameBack }) {
  return (
    <StatusBadge tone={cameBack.kind === 'cancelled' ? 'slate' : 'amber'} className="w-fit">
      {cameBackText(cameBack).badge}
    </StatusBadge>
  )
}

/** One line under the badge, clamped to two; the whole note on hover. */
export function CameBackLine({ cameBack }: { cameBack: CameBack }) {
  const text = cameBackText(cameBack).line
  return (
    <span
      title={text}
      data-quiet={cameBack.kind === 'cancelled'}
      className="mt-0.5 line-clamp-2 block text-status-amber-fg text-xs [overflow-wrap:anywhere] data-[quiet=true]:text-muted-foreground"
    >
      {text}
    </span>
  )
}
