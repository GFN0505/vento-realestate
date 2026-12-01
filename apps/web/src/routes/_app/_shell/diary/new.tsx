import { createFileRoute } from '@tanstack/react-router'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'
import { ModuleForbiddenError } from '@/features/shell/module-route'
import { EntryPage } from '@/features/site-diary/form/entry-page'
import { loadEntrySetup } from '@/features/site-diary/setup/load-setup'
import { can } from '@/lib/permissions'

const short = (v: unknown) => (typeof v === 'string' && v.length <= 64 ? v : undefined)

// New diary entry on every screen (plan question 4). Precached by the service worker, and the
// one address that opens with no signal (decision 0031).
export const Route = createFileRoute('/_app/_shell/diary/new')({
  staticData: { ownOfflineBanner: true },
  codeSplitGroupings: [['loader', 'component']],
  // `project` is the shell's; `area` picks the area ('' = Site-wide).
  validateSearch: (search: Record<string, unknown>): { area?: string } => ({
    area: short(search.area),
  }),
  beforeLoad: ({ context }) => {
    const access = effectiveAccessFrom(context.queryClient)
    if (!can(access?.permissions ?? null, 'projects', 'create')) {
      throw new ModuleForbiddenError('projects')
    }
  },
  loader: ({ context }) => loadEntrySetup(context.queryClient),
  component: NewDiaryEntry,
})

function NewDiaryEntry() {
  const data = Route.useLoaderData()
  const search = Route.useSearch()
  return <EntryPage data={data} search={search} />
}
