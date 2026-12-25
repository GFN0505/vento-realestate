import type { FeatureKey } from '@vento/shared'
import { consoleOrpc } from '@/lib/console-client'
import type { ReleasesSearch } from '@/routes/_console/-search'

/** The whole catalog (about 45 rows), so no pagination (plan §5.3). */
export const releasesQuery = (filter: ReleasesSearch['filter']) =>
  consoleOrpc.console.releases.list.queryOptions({ input: { filter: filter ?? 'all' } })

export const releaseQuery = (key: FeatureKey) =>
  consoleOrpc.console.releases.get.queryOptions({ input: { key } })
