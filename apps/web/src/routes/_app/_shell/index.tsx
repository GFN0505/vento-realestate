import { createFileRoute } from '@tanstack/react-router'
import { canSeeChecklist, checklistQuery } from '@/features/checklist/checklist-queries'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'
import { type HomeDoor, loadHomeChunk } from '@/features/shell/home-doors'
import {
  needsFinanceHome,
  needsLandHome,
  needsProjectsHome,
  needsSalesHome,
  showsAttention,
} from '@/features/shell/home-kpis'
import { HomePage } from '@/features/shell/home-page'

/** Home's address: `?sheet=upload` is Upload document (Land & legal, phones), so Back closes it. */
type HomeSearch = { sheet?: 'upload' }

export const Route = createFileRoute('/_app/_shell/')({
  staticData: { projectFilter: true },
  // Hand-written, not zod: route search validation runs in the entry bundle.
  validateSearch: (search: Record<string, unknown>): HomeSearch =>
    search.sheet === 'upload' ? { sheet: 'upload' } : {},
  // The sheet isn't a dep: opening Upload document never refetches Home.
  loaderDeps: ({ search }) => ({ entity: search.entity, project: search.project }),
  loader: ({ context: { queryClient }, deps }) => {
    // The numbers' icons load beside the page, not in the first-load bundle (kpi-icon.tsx).
    void import('@/features/shell/kpi-glyphs')
    const access = effectiveAccessFrom(queryClient)
    if (!access) return
    // Not awaited: Home never waits for the checklist; it appears as soon as it arrives.
    if (canSeeChecklist(access)) void queryClient.prefetchQuery(checklistQuery())
    // Each module's tiles, queue and panels: their code and their reads start together. Offline:
    // the tile stays plain and the section is left out; the next visit tries again.
    const start = (door: HomeDoor, prefetch: () => Promise<unknown>) => {
      loadHomeChunk(door).catch(() => {})
      prefetch().catch(() => {})
    }
    if (needsLandHome(access)) {
      start('land', () =>
        import('@/features/land/home/land-home-prefetch').then((m) =>
          m.prefetchLandHome(queryClient, deps.entity),
        ),
      )
    }
    if (needsProjectsHome(access)) {
      start('projects', () =>
        import('@/features/projects/home/projects-home-prefetch').then((m) =>
          m.prefetchProjectsHome(queryClient, deps, access),
        ),
      )
    }
    if (needsSalesHome(access)) {
      start('sales', () =>
        import('@/features/sales/home/sales-home-prefetch').then((m) =>
          m.prefetchSalesHome(queryClient, deps),
        ),
      )
    }
    if (needsFinanceHome(access)) {
      start('finance', () =>
        import('@/features/finance/home/finance-home-prefetch').then((m) =>
          m.prefetchFinanceHome(queryClient, deps),
        ),
      )
    }
    if (showsAttention(access)) {
      start('attention', () =>
        import('@/features/shell/attention/attention-prefetch').then((m) =>
          m.prefetchAttention(queryClient, deps, access),
        ),
      )
    }
  },
  component: HomePage,
})
