import { createFileRoute } from '@tanstack/react-router'
import { BrandingPage } from '@/features/branding/branding-page'
import { brandingQuery } from '@/features/branding/branding-queries'
import { validateBrandingSearch } from '@/features/branding/branding-search'
import { moduleGuard } from '@/features/shell/module-route'

// Settings → Branding (Sales slice 3, J-ONB-14): the organization's brand, or one company's own
// with `?company=`. Organization-wide: the company switcher hides here (decision 0014).
export const Route = createFileRoute('/_app/_shell/settings/branding')({
  staticData: { module: 'settings', orgWide: true },
  codeSplitGroupings: [['loader', 'component']],
  beforeLoad: moduleGuard('settings'),
  validateSearch: validateBrandingSearch,
  loaderDeps: ({ search: { company } }) => ({ company }),
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps }) =>
    queryClient.prefetchQuery(brandingQuery(deps.company)),
  component: BrandingPage,
})
