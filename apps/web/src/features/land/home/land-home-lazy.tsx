import { type ComponentType, lazy, type ReactNode, Suspense, useState } from 'react'
import { StatCard } from '@/components/stat-card'
import { Skeleton } from '@/components/ui/skeleton'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import type { LiveKpi } from '@/features/shell/home-kpis'
import { isExecutiveLand } from './land-home-role'

/*
 * Home's door to Land & title. This file is in Home's first load, so it holds only the lazy
 * imports and their placeholders; the tiles, queues, panels and upload come in one chunk that
 * Home's loader starts with the page.
 */

type LandHomeModule = typeof import('./land-home')
let modulePromise: Promise<LandHomeModule> | null = null

/** A failed download (offline) is forgotten, so the next visit tries again. */
export function loadLandHome(): Promise<LandHomeModule> {
  modulePromise ??= import('./land-home').catch((error: unknown) => {
    modulePromise = null
    throw error
  })
  return modulePromise
}

type TileProps = { live: LiveKpi; label: string; icon: ReactNode }

/** Couldn't download: the tile stays as it was before Land & title shipped. */
function PlainTile({ label, icon }: TileProps) {
  return <StatCard label={label} icon={icon} />
}

function Nothing() {
  return null
}

/**
 * A lazy part that falls back when the chunk can't download. React keeps a lazy component's
 * first answer for good, so after a fallback the next mount (the next visit to Home) starts a
 * fresh one and downloads again.
 */
function retryingLazy<P extends object>(
  pick: (m: LandHomeModule) => ComponentType<P>,
  fallback: ComponentType<P>,
) {
  let failed = false
  const make = () =>
    lazy<ComponentType<P>>(() =>
      loadLandHome().then(
        (m) => ({ default: pick(m) }),
        () => {
          failed = true
          return { default: fallback }
        },
      ),
    )
  let current = make()
  /** The lazy component for a new mount: a fresh one after a fallback. */
  return () => {
    if (failed) {
      failed = false
      current = make()
    }
    return current
  }
}

/** Picks the part once per mount, so a re-render never swaps it. */
function usePart<P>(next: () => ComponentType<P>): ComponentType<P> {
  return useState(next)[0]
}

const nextTile = retryingLazy<TileProps>((m) => m.LandTile, PlainTile)
const nextSection = retryingLazy<Record<string, never>>((m) => m.LandHomeSection, Nothing)

/** A live Land & title number (Titles in progress, Encumbrances blocking sales). */
export function LazyLandTile(props: TileProps) {
  const Tile = usePart(nextTile)
  return (
    <Suspense
      fallback={
        <StatCard
          label={props.label}
          icon={props.icon}
          value={<Skeleton className="inline-block h-[0.8em] w-10" />}
          detail={<Skeleton className="h-3 w-32" />}
        />
      }
    >
      <Tile {...props} />
    </Suspense>
  )
}

/**
 * The queue and panels' space is held while the chunk arrives, so nothing jumps: owners and
 * admins get *Needs attention* alone, in the queue's column.
 */
export function LazyLandHomeSection() {
  const Section = usePart(nextSection)
  const executive = isExecutiveLand(useEffectiveAccess().roleKey)
  return (
    <Suspense
      fallback={
        <div aria-hidden className="grid items-start gap-5 lg:grid-cols-[1.4fr_1fr]">
          <div className="h-[244px] rounded-xl border bg-card" />
          {!executive && <div className="h-[212px] rounded-xl border bg-card max-lg:hidden" />}
        </div>
      }
    >
      <Section />
    </Suspense>
  )
}
