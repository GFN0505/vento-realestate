import { useQueryClient } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { uuidParam } from '@vento/ui/lib/search-params'
import { PageSkeleton } from '@vento/ui/shell/page-skeleton'
import { lazy, Suspense } from 'react'
import { LazyNotFoundPage } from '@/components/errors/lazy-pages'
import {
  type EffectiveAccess,
  useEffectiveAccess,
} from '@/features/preview/use-effective-permissions'
import { projectQuery } from '@/features/projects/projects-queries'
import { can } from '@/lib/permissions'

/*
 * The import route's own chunk is this door: the 404 for anyone who may not import (owner, 14 Dec
 * 2026), and the page in the next chunk, its download started the moment this one runs, beside
 * the project's read. Home's first load names only this chunk (it is at its budget).
 */

/**
 * canImportSales (register-access.ts), spelt out: importing it would add its chunk's name to
 * Home's first load. register-access.test.ts keeps the two in step.
 */
export function doorOpens(a: Pick<EffectiveAccess, 'features' | 'permissions' | 'roleKey'>) {
  return (
    (a.roleKey === 'owner' || a.roleKey === 'admin') &&
    a.features.has('sales') &&
    a.features.has('platform.import') &&
    can(a.permissions, 'sales', 'create')
  )
}

let page: Promise<typeof import('./register-import-page')> | null = null
const load = () => {
  page ??= import('./register-import-page').catch((error: unknown) => {
    page = null
    throw error
  })
  return page
}

const Page = lazy(() => load().then((m) => ({ default: m.RegisterImportPage })))
const route = getRouteApi('/_app/_shell/sales_/import')

export function RegisterImportRoute() {
  const access = useEffectiveAccess()
  const queryClient = useQueryClient()
  const project = uuidParam((route.useSearch() as { project?: unknown }).project)
  // The shell's own 404 page, drawn here: a notFound thrown while rendering isn't caught.
  if (!doorOpens(access)) return <LazyNotFoundPage />
  void load().catch(() => {})
  if (project) void queryClient.prefetchQuery(projectQuery(project))
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Page />
    </Suspense>
  )
}
