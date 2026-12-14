import type { QueryClient } from '@tanstack/react-query'
import { notFound } from '@tanstack/react-router'
import type { FeatureKey } from '@vento/shared'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'
import { ModuleForbiddenError } from './module-forbidden-error'
import { canView, isAvailable, type NavKey, navItem } from './nav'

export { ModuleForbiddenError }

/**
 * `beforeLoad` for a module's routes. It runs before any loader, so a member who can't open the
 * module never requests its data. A module the organization doesn't have is a 404 for every
 * role (to them it doesn't exist); one the role can't view is a 403 (decision 12).
 */
export function moduleGuard(key: NavKey) {
  const item = navItem(key)
  return ({ context }: { context: { queryClient: QueryClient } }) => {
    const access = effectiveAccessFrom(context.queryClient)
    if (!access || !isAvailable(access, item)) throw notFound()
    if (item.module && !canView(access, item)) throw new ModuleForbiddenError(item.module)
  }
}

/**
 * `beforeLoad` for a page inside a module that has its own flag (Applications, the application
 * form's settings: `sales.applications`). Off for the organization, the page doesn't exist: a 404
 * before any loader, whatever the role. Run after the module's own guard.
 */
export function featureGuard(flag: FeatureKey) {
  return ({ context }: { context: { queryClient: QueryClient } }) => {
    const access = effectiveAccessFrom(context.queryClient)
    if (!access?.features.has(flag)) throw notFound()
  }
}
