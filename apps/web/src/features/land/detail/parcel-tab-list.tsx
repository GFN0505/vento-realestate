import { cn } from '@vento/ui/lib/utils'
import type { KeyboardEvent } from 'react'
import type { ParcelTab } from './parcel-search'

type Props = {
  tabs: readonly ParcelTab[]
  current: ParcelTab
  label: (tab: ParcelTab) => string
  onTab: (tab: ParcelTab) => void
  /** Hover or focus on a tab: start loading what it shows. */
  onIntent?: (tab: ParcelTab) => void
}

/** The parcel's tabs (WAI-ARIA tabs: arrows, Home and End move between them). */
export function ParcelTabList({ tabs, current, label, onTab, onIntent }: Props) {
  function onKeyDown(event: KeyboardEvent) {
    const at = tabs.indexOf(current)
    const to =
      event.key === 'ArrowRight'
        ? (at + 1) % tabs.length
        : event.key === 'ArrowLeft'
          ? (at - 1 + tabs.length) % tabs.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : -1
    const next = tabs[to]
    if (!next) return
    event.preventDefault()
    onTab(next)
    document.getElementById(`parcel-tab-${next}`)?.focus()
  }

  return (
    <div
      role="tablist"
      aria-label="Parcel"
      onKeyDown={onKeyDown}
      className="-mb-px flex min-w-0 gap-1 overflow-x-auto [scrollbar-width:none]"
    >
      {tabs.map((t) => (
        <button
          key={t}
          id={`parcel-tab-${t}`}
          type="button"
          role="tab"
          aria-selected={current === t}
          aria-controls="parcel-tab-panel"
          tabIndex={current === t ? 0 : -1}
          onClick={() => onTab(t)}
          onPointerEnter={onIntent && (() => onIntent(t))}
          onFocus={onIntent && (() => onIntent(t))}
          className={cn(
            'scroll-mt-[calc(var(--topbar-height)+1rem)] min-h-11 shrink-0 whitespace-nowrap border-b-2 px-2.5 font-semibold text-[13px] tabular-nums outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring lg:min-h-12',
            current === t
              ? 'border-primary text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {label(t)}
        </button>
      ))}
    </div>
  )
}
