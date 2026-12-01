import { FlagIcon, PlusIcon, TrendingUpIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AddEntryLink } from '@/features/site-diary/feed/add-entry-link'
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
}

// A strip behind the button, so the page's last row reads clearly under it (UI review U12).
const BAR =
  'fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-2 md:hidden'

/**
 * Phones: the project's one sticky action above the tabs, following the tab: **Add diary entry**
 * on the Site diary, **Add item** on the BoQ, nothing on Issues, else the header's primary.
 */
export function PhoneAction({
  tab,
  projectId,
  primary,
  onPrimary,
  onIntent,
  addEntry,
  addItem,
}: Props) {
  if (tab === 'diary' && addEntry) {
    return (
      <div className={BAR}>
        <AddEntryLink projectId={projectId} className="h-11 w-full shadow-lg" />
      </div>
    )
  }
  if (tab === 'boq') {
    return addItem ? (
      <div className={BAR}>
        <Button onClick={addItem} className="h-11 w-full shadow-lg">
          <PlusIcon aria-hidden />
          Add item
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
