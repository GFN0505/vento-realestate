import { createFileRoute } from '@tanstack/react-router'
import { ApplicationFormPage } from '@/features/sales/application-form/application-form-page'
import { featureGuard, moduleGuard } from '@/features/shell/module-route'

const salesGuard = moduleGuard('sales')
const applicationsGuard = featureGuard('sales.applications')

// Settings → Application form (Sales slice 4 plan §8): each company's buyer application form,
// `?company=` picking which. Sales view and `sales.applications` (a 404 without it); changing it
// needs Documents edit for that company, which the page and the server check. The page has its
// own company picker, so the top bar's switcher hides (decision 0014).
export const Route = createFileRoute('/_app/_shell/settings/application-form')({
  staticData: { module: 'sales', orgWide: true },
  codeSplitGroupings: [['loader', 'component']],
  beforeLoad: (context) => {
    // The flag first: without it the page doesn't exist, whatever the person's role.
    applicationsGuard(context)
    salesGuard(context)
  },
  // Read as typed here and checked in the page's own chunk (uuidParam).
  validateSearch: (search: Record<string, unknown>) => search as { company?: string },
  component: ApplicationFormPage,
})
