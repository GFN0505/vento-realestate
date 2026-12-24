import { useSearch } from '@tanstack/react-router'
import { uuidParam } from '@vento/ui/lib/search-params'

/**
 * The top bar's company and project as Home's reads send them (decisions 0014, 0030): ids from
 * the address, which the server intersects with the viewer's scope.
 */
export function useHomeFilter(): { entityId: string | undefined; projectId: string | undefined } {
  const entityId = useSearch({ from: '/_app/_shell', select: (s) => uuidParam(s.entity) })
  const projectId = useSearch({ from: '/_app/_shell', select: (s) => uuidParam(s.project) })
  return { entityId, projectId }
}
