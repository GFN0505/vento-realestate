import type { ProjectDetail } from '@vento/shared'
import { LoaderCircleIcon } from 'lucide-react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { Button } from '@/components/ui/button'
import type { ProjectSave } from './use-project-save'

/** What the notice needs from a save; the run itself isn't its business. */
type SaveState = Omit<ProjectSave, 'run'>

/**
 * Why the sheet's save didn't go through; when someone saved first, **Check the latest** loads
 * their save under what this person changed, then says so.
 */
export function SaveProblem({
  save,
  onLatest,
}: {
  save: SaveState
  onLatest: (latest: ProjectDetail) => void
}) {
  return (
    <>
      <SaveErrorAlert error={save.error} />
      {save.stale && (
        <Button
          type="button"
          variant="outline"
          disabled={save.checking}
          onClick={() => void save.checkLatest(onLatest)}
          className="self-start max-md:h-11"
        >
          {save.checking && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          Check the latest
        </Button>
      )}
      <p role="status" className="text-[13px] text-muted-foreground empty:hidden">
        {save.refreshed ? 'Showing the latest. Your changes are still here.' : ''}
      </p>
    </>
  )
}
