import { cn } from '@vento/ui/lib/utils'
import { ChevronDownIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { type BannerProps, BOX, type Group, GroupBanner } from './group-banners'
import { plural } from './register-words'

/** Types first (they decide sizes and units), then blocks, then the paid-as-at date. */
const ORDER: Record<Group['kind'], number> = { type: 0, block: 1, asAt: 2 }

type Props = BannerProps & {
  groups: readonly Group[]
  /** Phones: the banners fold into one card. */
  collapsible?: boolean
}

/**
 * *Fix many rows at once*: the group banners in order of kind. On phones they fold into one
 * card, "3 things to fix for many rows at once", so the rows aren't pushed a screen down.
 */
export function GroupBanners({ groups, collapsible = false, ...rest }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  if (groups.length === 0) return null
  const sorted = [...groups].sort((a, b) => ORDER[a.kind] - ORDER[b.kind])
  const list = (
    <ul id={`${id}-list`} aria-label="Fix many rows at once" className="flex flex-col gap-2">
      {sorted.map((g) => (
        <li key={`${g.kind}:${g.key}`} className={BOX}>
          <GroupBanner group={g} {...rest} />
        </li>
      ))}
    </ul>
  )
  if (!collapsible) return list
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        onClick={() => setOpen((on) => !on)}
        className={cn(
          BOX,
          'min-h-11 flex-row items-center justify-between text-left font-medium outline-hidden focus-visible:ring-[3px] focus-visible:ring-ring/30',
        )}
      >
        {plural(groups.length, 'thing', 'things')} to fix for many rows at once
        <ChevronDownIcon
          aria-hidden
          className={cn('size-4 shrink-0 transition-transform', open && 'rotate-180')}
        />
      </button>
      {open && list}
    </div>
  )
}
