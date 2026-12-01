import type { ProjectDetail } from '@vento/shared'
import { type ComponentType, lazy, Suspense } from 'react'
import type { ProjectSearch } from '../detail/project-search'
import type { ProjectAddress } from '../detail/use-project-address'
import { CostsSkeleton } from './costs-skeleton'

/*
 * The BoQ and Budget vs actual tabs (slice 3), each in its own chunk: the project page loads one
 * only when it's opened (or its tab is hovered), so the plan stays as light as it was.
 */

export type CostsTabProps = {
  project: ProjectDetail
  search: ProjectSearch
  address: ProjectAddress
  /** projects.create, and the project writable: Add item. */
  canAdd: boolean
  /** projects.edit, and the project writable: change and remove items. */
  canEdit: boolean
}

type Loader = () => Promise<{ default: ComponentType<CostsTabProps> }>

function once(load: Loader) {
  let promise: ReturnType<Loader> | null = null
  const get = () => {
    promise ??= load().catch((error: unknown) => {
      promise = null
      throw error
    })
    return promise
  }
  return { get, Tab: lazy(get) }
}

const boq = once(() => import('./boq-tab').then((m) => ({ default: m.BoqTab })))
const budget = once(() => import('./budget-tab').then((m) => ({ default: m.BudgetTab })))

/** On hover or focus of the BoQ or Budget vs actual tab. */
export function preloadCostsTab(tab: 'boq' | 'budget'): void {
  ;(tab === 'boq' ? boq : budget).get().catch(() => {})
}

export function LazyCostsTab({ tab, ...props }: CostsTabProps & { tab: 'boq' | 'budget' }) {
  const { Tab } = tab === 'boq' ? boq : budget
  return (
    <Suspense fallback={<CostsSkeleton tab={tab} />}>
      <Tab {...props} />
    </Suspense>
  )
}
