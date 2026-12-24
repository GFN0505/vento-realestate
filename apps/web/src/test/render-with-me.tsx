import type { QueryClient } from '@tanstack/react-query'
import type { Me, Role } from '@vento/shared'
import { renderWithMe as render } from '@vento/ui/test/render-with-me'
import type { ReactNode } from 'react'
import { rolesQuery } from '@/features/preview/use-effective-permissions'
import { client, orpc } from '@/lib/orpc'

/**
 * Renders with `me` already loaded, as the `_app` guard guarantees inside the shell, through
 * this app's client. Pass the roles too when a test previews one (the guard loads them first).
 */
export function renderWithMe(
  ui: ReactNode,
  me: Me,
  roles?: Role[],
  /** Other cached queries the component reads (e.g. the setup checklist). */
  seed?: (queryClient: QueryClient) => void,
) {
  return render(ui, me, {
    vento: { client, orpc },
    seed(queryClient) {
      if (roles) {
        queryClient.setQueryData(rolesQuery().queryKey, {
          items: roles,
          page: 1,
          pageSize: roles.length,
          total: roles.length,
          requiredForEveryone: false,
        })
      }
      seed?.(queryClient)
    },
  })
}
