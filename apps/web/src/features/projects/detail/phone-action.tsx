import { useQuery } from '@tanstack/react-query'
import { FlagIcon, PackagePlusIcon, PlusIcon, TrendingUpIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AddEntryLink } from '@/features/site-diary/feed/add-entry-link'
import { ImportBoqLink } from '../costs/boq-states'
import { boqListQuery } from '../costs/costs-queries'
import { PROJECTS_COPY } from '../project-words'
import type { PrimaryAction } from './project-abilities'
import type { ProjectTab } from './project-search'

type Props = {
  tab: ProjectTab
  projectId: string
  primary: PrimaryAction
  onPrimary: () => void
  onIntent: () => void
  /** The diary's Add diary entry, where the viewer may. */
  addEntry: boolean
  /** The BoQ's Add item, where the viewer may. */
  addItem: (() => void) | null
  /** The project, when the viewer may import a BoQ (Excel import in the plan). */
  importTo: string | null
  /** Purchases' Request materials, where the viewer may. */
  request: (() => void) | null
  /** Units' Add units (Sales), where the viewer may add units. */
  addUnits: (() => void) | null
}

// A strip behind the button, so the page's last row reads clearly under it (UI review U12).
/** Whether the BoQ has no items, from the tab's own first page (nothing extra is fetched). */
function useBoqEmpty(projectId: string, on: boolean): boolean {
  const list = useQuery({ ...boqListQuery({ projectId, page: 1 }), enabled: false })
  return on && list.data?.summary.itemCount === 0
}

const BAR =
  'fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-2 md:hidden'

/**
 * Phones: the project's one sticky action above the tabs, following the tab: **Add diary entry**
 * on the Site diary, **Add item** on the BoQ, **Request materials** on Purchases, nothing on
 * Issues, **Add units** on Units (for those who add them), else the header's primary.
 */
export function PhoneAction({
  tab,
  projectId,
  primary,
  onPrimary,
  onIntent,
  addEntry,
  addItem,
  importTo,
  request,
  addUnits,
}: Props) {
  const boqEmpty = useBoqEmpty(projectId, tab === 'boq' && importTo !== null)
  if (tab === 'diary' && addEntry) {
    return (
      <div className={BAR}>
        <AddEntryLink projectId={projectId} className="h-11 w-full shadow-lg" />
      </div>
    )
  }
  if (tab === 'boq') {
    // An empty BoQ: importing the QS's file is the one primary (UI review polish).
    if (boqEmpty && importTo) {
      return (
        <div className={BAR}>
          <ImportBoqLink projectId={importTo} className="h-11 w-full shadow-lg" />
        </div>
      )
    }
    return addItem ? (
      <div className={BAR}>
        <Button onClick={addItem} className="h-11 w-full shadow-lg">
          <PlusIcon aria-hidden />
          Add item
        </Button>
      </div>
    ) : null
  }
  if (tab === 'purchases') {
    return request ? (
      <div className={BAR}>
        <Button onClick={request} className="h-11 w-full shadow-lg">
          <PackagePlusIcon aria-hidden />
          Request materials
        </Button>
      </div>
    ) : null
  }
  if (tab === 'units') {
    return addUnits ? (
      <div className={BAR}>
        <Button onClick={addUnits} className="h-11 w-full shadow-lg">
          <PlusIcon aria-hidden />
          Add units
        </Button>
      </div>
    ) : null
  }
  if (!primary || tab === 'issues') return null
  return (
    <div className={BAR}>
      <Button
        onClick={onPrimary}
        onPointerDown={primary.kind === 'progress' ? onIntent : undefined}
        className="h-11 w-full shadow-lg"
      >
        {primary.kind === 'progress' ? <TrendingUpIcon aria-hidden /> : <FlagIcon aria-hidden />}
        {primary.kind === 'progress' ? PROJECTS_COPY.updateProgress : primary.next.label}
      </Button>
    </div>
  )
}
