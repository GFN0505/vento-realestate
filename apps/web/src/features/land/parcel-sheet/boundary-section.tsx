import { type SizeEntry, toSqm } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ChevronDownIcon } from 'lucide-react'
import { type ClipboardEvent, lazy, Suspense, useCallback, useId, useRef, useState } from 'react'
import { useWatch } from 'react-hook-form'
import type { AddParcelBoundaryHandle } from '../boundary/add-parcel-boundary'
import type { ParcelForm } from './parcel-values'

/*
 * The section's fields come from the `boundary` chunk (shared with Edit boundary), downloaded
 * as soon as Add parcel opens, so the grid, the paste and the area check work later even if the
 * connection drops.
 */
let boundaryPromise: Promise<typeof import('../boundary/boundary')> | null = null

/** A failed download (offline) is forgotten, so the next attempt refetches. */
function loadBoundary() {
  boundaryPromise ??= import('../boundary/boundary').catch((error: unknown) => {
    boundaryPromise = null
    throw error
  })
  return boundaryPromise
}

export function preloadBoundary(): void {
  loadBoundary().catch(() => {
    // Offline: opening the section tries again.
  })
}

const Fields = lazy(() => loadBoundary().then((m) => ({ default: m.AddParcelBoundary })))

const SIZE = /^\d{1,10}(\.\d{1,4})?$/

/**
 * Three or more lines, each with two long numbers: a beacon table copied from Excel or a
 * survey plan's spreadsheet, rather than an address or a note.
 */
export function looksLikeBeaconTable(text: string): boolean {
  const rows = text.split(/\r\n|\n|\r/).filter((line) => line.trim() !== '')
  const numbered = rows.filter((line) => (line.match(/\d[\d,]{4,}(\.\d+)?/g) ?? []).length >= 2)
  return rows.length >= 3 && numbered.length >= 3
}

/** Add parcel's Boundary section: whether it's open, what it holds, and a paste that opens it. */
export function useBoundarySection() {
  const handle = useRef<AddParcelBoundaryHandle | null>(null)
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [pasted, setPasted] = useState<{ text: string; n: number } | null>(null)
  const show = (next: boolean) => {
    setOpen(next)
    if (next) setMounted(true)
  }
  return {
    handle,
    open,
    mounted,
    dirty,
    pasted,
    toggle: () => show(!open),
    reveal: () => show(true),
    onDirtyChange: useCallback((next: boolean) => setDirty(next), []),
    /**
     * Plan §8: a beacon table pasted anywhere in the sheet (a text field, not a note) opens the
     * section and fills the grid; the grid's own cells handle their paste first.
     */
    onPaste: (event: ClipboardEvent<HTMLFormElement>) => {
      const target = event.target as HTMLElement
      if (event.defaultPrevented || target.tagName === 'TEXTAREA') return
      const text = event.clipboardData.getData('text/plain')
      if (!looksLikeBeaconTable(text)) return
      event.preventDefault()
      show(true)
      setPasted((p) => ({ text, n: (p?.n ?? 0) + 1 }))
    },
  }
}

export type BoundarySection = ReturnType<typeof useBoundarySection>

/** "Boundary (optional)" under Size (plan §8): collapsed by default; once opened, it stays mounted. */
export function BoundarySectionField({
  section,
  form,
}: {
  section: BoundarySection
  form: ParcelForm
}) {
  const id = useId()
  const [state, size] = useWatch({ control: form.control, name: ['state', 'size'] })
  const sizeSqm = sizeSqmOf(size)

  return (
    <div className="flex flex-col gap-3 rounded-[10px] border px-4 py-3">
      <button
        type="button"
        aria-expanded={section.open}
        aria-controls={`${id}-panel`}
        onClick={section.toggle}
        onPointerEnter={preloadBoundary}
        onFocus={preloadBoundary}
        className="-mx-1 flex min-h-11 items-center justify-between gap-3 rounded-md px-1 text-left outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8"
      >
        <span className="flex flex-col">
          <span className="font-semibold text-sm">Boundary (optional)</span>
          <span className="text-muted-foreground text-xs">
            Type or paste the beacons from the survey plan.
          </span>
        </span>
        <ChevronDownIcon
          aria-hidden
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none',
            section.open && 'rotate-180',
          )}
        />
      </button>
      <div id={`${id}-panel`} hidden={!section.open}>
        {section.mounted && (
          <Suspense
            fallback={
              <div aria-hidden className="flex flex-col gap-5">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-40 w-full" />
              </div>
            }
          >
            <Fields
              handle={section.handle}
              state={state}
              sizeSqm={sizeSqm}
              pasted={section.pasted}
              onDirtyChange={section.onDirtyChange}
            />
          </Suspense>
        )}
      </div>
    </div>
  )
}

/** The size typed so far in m², or null while it isn't a size. */
function sizeSqmOf(size: { value: string; unit: SizeEntry['unit']; plotSizeSqm: string }) {
  const value = size.value.trim()
  if (!SIZE.test(value) || /^0+(\.0+)?$/.test(value)) return null
  const plot = size.plotSizeSqm.trim()
  return toSqm({ value, unit: size.unit, plotSizeSqm: plot && SIZE.test(plot) ? plot : null })
}
