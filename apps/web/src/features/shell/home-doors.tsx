import { type ComponentType, lazy, type ReactNode, Suspense, useState } from 'react'
import { StatCard } from '@/components/stat-card'
import { Skeleton } from '@/components/ui/skeleton'
import type { LiveKpi } from './home-kpis'

/*
 * Home's doors to the modules' own home parts. This file is in Home's first load, so it holds
 * only the lazy imports and their placeholders; each module's tiles, queues and panels come in
 * its own chunk, which Home's loader starts with the page. Adding a module is one entry below.
 */

type TileProps = { live: LiveKpi; label: string; icon: ReactNode }
type HomeChunk = { HomeTile?: ComponentType<TileProps>; HomeSection: ComponentType }

const LOADERS = {
  land: () => import('@/features/land/home/land-home'),
  projects: () => import('@/features/projects/home/projects-home'),
  sales: () => import('@/features/sales/home/sales-home'),
  finance: () => import('@/features/finance/home/finance-home'),
  attention: () => import('@/features/shell/attention/needs-attention'),
} satisfies Record<string, () => Promise<HomeChunk>>

export type HomeDoor = keyof typeof LOADERS

const promises = new Map<HomeDoor, Promise<HomeChunk>>()

/** A failed download (offline) is forgotten, so the next visit tries again. */
export function loadHomeChunk(door: HomeDoor): Promise<HomeChunk> {
  let promise = promises.get(door)
  if (!promise) {
    promise = LOADERS[door]().catch((error: unknown) => {
      promises.delete(door)
      throw error
    })
    promises.set(door, promise)
  }
  return promise
}

/** Couldn't download: the tile stays as it was before the module shipped; no section. */
const PlainTile = ({ label, icon }: TileProps) => <StatCard label={label} icon={icon} />
const Nothing = () => null

type Kind = 'HomeTile' | 'HomeSection'
/** A tile takes its props; a section takes none (and ignores them). */
type Part = ComponentType<TileProps>
const parts = new Map<string, { failed: boolean; current: Part }>()

/**
 * The lazy part for a new mount. React keeps a lazy component's first answer for good, so after
 * a fallback (offline) the next mount, the next visit to Home, starts a fresh one.
 */
function part(door: HomeDoor, kind: Kind): Part {
  const key = door + kind
  let entry = parts.get(key)
  if (!entry || entry.failed) {
    const made = { failed: false, current: Nothing as Part }
    const fallback = kind === 'HomeTile' ? PlainTile : Nothing
    made.current = lazy(() =>
      loadHomeChunk(door).then(
        (m) => ({ default: (m[kind] ?? fallback) as Part }),
        () => {
          made.failed = true
          return { default: fallback as Part }
        },
      ),
    )
    entry = made
    parts.set(key, entry)
  }
  return entry.current
}

/** A live number from a module (Titles in progress, Project progress…). */
export function LazyHomeTile({ module, ...props }: TileProps & { module: HomeDoor }) {
  // Picked once per mount, so a re-render never swaps it.
  const Tile = useState(() => part(module, 'HomeTile'))[0]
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
 * A module's queue and panels. Their space is held while the chunk arrives, so nothing jumps:
 * Land & title and Projects (and Sales with its queue, `split`) are a queue beside a panel; the
 * others (*Needs attention*, Sales' panels alone, Finance's queue) one card.
 */
export function LazyHomeSection({ module, split }: { module: HomeDoor; split?: boolean }) {
  const Section = useState(() => part(module, 'HomeSection'))[0] as unknown as ComponentType
  return (
    <Suspense
      fallback={
        split || module === 'land' || module === 'projects' ? (
          <div aria-hidden className="grid items-start gap-5 lg:grid-cols-[1.4fr_1fr]">
            <div className="h-[244px] rounded-xl border bg-card" />
            <div className="h-[212px] rounded-xl border bg-card max-lg:hidden" />
          </div>
        ) : (
          <div aria-hidden className="h-[244px] rounded-xl border bg-card" />
        )
      }
    >
      <Section />
    </Suspense>
  )
}
