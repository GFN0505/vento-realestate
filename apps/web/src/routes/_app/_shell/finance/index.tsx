import { createFileRoute } from '@tanstack/react-router'
import { OverviewRoute } from '@/features/finance/overview/overview-door'
import { prefetchOverview } from '@/features/finance/overview/overview-queries'

// Finance → Overview (Finance slice 1, decision 0055): `/finance` opens here, where the money
// stands for the top bar's company or all companies. Follows the shell's company only.
export const Route = createFileRoute('/_app/_shell/finance/')({
  // The loader travels with the door's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  loaderDeps: ({ search }) => ({ entity: (search as { entity?: string }).entity }),
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps }) => prefetchOverview(queryClient, deps),
  component: OverviewRoute,
})
