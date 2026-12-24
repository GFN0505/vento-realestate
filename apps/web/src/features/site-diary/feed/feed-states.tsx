import { EmptyState } from '@vento/ui/components/empty-state'
import { Button } from '@vento/ui/ui/button'
import { CloudOffIcon, NotebookPenIcon, SearchXIcon } from 'lucide-react'
import { AddEntryLink } from './add-entry-link'
import type { DiaryFeedFilter } from './diary-search'
import { DIARY_COPY } from './feed-words'

type EmptyProps = {
  filter: DiaryFeedFilter
  onClear: () => void
  /** null: the viewer can't add entries. */
  add: { projectId?: string } | null
  project: boolean
}

/** Nothing to show: this filter matched nothing, or there are no entries yet. */
export function FeedEmpty({ filter, onClear, add, project }: EmptyProps) {
  if (filter !== 'all') {
    return (
      <EmptyState
        icon={SearchXIcon}
        action={
          <Button variant="outline" onClick={onClear} className="max-md:h-11">
            {DIARY_COPY.showAll}
          </Button>
        }
      >
        {filter === 'mine' ? DIARY_COPY.emptyMine : DIARY_COPY.filtered}
      </EmptyState>
    )
  }
  return (
    <EmptyState icon={NotebookPenIcon} action={add && <AddEntryLink projectId={add.projectId} />}>
      {add ? (project ? DIARY_COPY.emptyProject : DIARY_COPY.empty) : DIARY_COPY.emptyReader}
    </EmptyState>
  )
}

export function FeedError({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  return (
    <EmptyState
      icon={CloudOffIcon}
      action={
        <Button variant="outline" onClick={onRetry} disabled={retrying} className="max-md:h-11">
          Try again
        </Button>
      }
    >
      <span role="alert">{DIARY_COPY.loadError}</span>
    </EmptyState>
  )
}
