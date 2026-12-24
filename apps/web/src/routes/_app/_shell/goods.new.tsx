import { createFileRoute } from '@tanstack/react-router'
import { uuidParam } from '@vento/ui/lib/search-params'
import { GoodsPage, type GoodsSearch } from '@/features/goods/goods-page'
import { loadGoodsSetup } from '@/features/goods/goods-setup'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'
import { ModuleForbiddenError, moduleGuard } from '@/features/shell/module-route'
import { can } from '@/lib/permissions'

const guard = moduleGuard('vendors')

// Receive goods (Projects slice 4, behind `projects.procurement` through the Vendors entry's
// guard): `?po=` names the PO, `?from=` reopens a refused delivery (Edit and send again).
// Precached by the service worker, and with the diary form the addresses that open with no
// signal (decision 0031). Viewers and Finance can't receive goods.
export const Route = createFileRoute('/_app/_shell/goods/new')({
  staticData: { module: 'projects', ownOfflineBanner: 'deliveries' },
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: (search: Record<string, unknown>): GoodsSearch => ({
    po: uuidParam(search.po),
    from: uuidParam(search.from),
  }),
  beforeLoad: ({ context }) => {
    guard({ context })
    const access = effectiveAccessFrom(context.queryClient)
    if (!can(access?.permissions ?? null, 'projects', 'create')) {
      throw new ModuleForbiddenError('projects')
    }
  },
  loaderDeps: ({ search }) => ({ from: search.from }),
  loader: ({ context, deps }) => loadGoodsSetup(context.queryClient, deps.from),
  component: ReceiveGoods,
})

function ReceiveGoods() {
  return <GoodsPage data={Route.useLoaderData()} search={Route.useSearch()} />
}
