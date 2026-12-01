import { CircleAlertIcon, LoaderCircleIcon } from 'lucide-react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { ItemSave } from './use-item-save'

/**
 * Why the item didn't save; when someone saved first, **Check the latest** loads their save
 * under what this person changed, then says so.
 */
export function ItemSaveProblem({
  save,
  onCheck,
}: {
  save: Omit<ItemSave, 'run'>
  onCheck: () => void
}) {
  return (
    <>
      {typeof save.error === 'string' ? (
        <Alert variant="destructive" aria-live="polite">
          <CircleAlertIcon aria-hidden />
          <AlertDescription>{save.error}</AlertDescription>
        </Alert>
      ) : (
        <SaveErrorAlert error={save.error} />
      )}
      {save.stale && (
        <Button
          type="button"
          variant="outline"
          disabled={save.checking}
          onClick={onCheck}
          className="self-start max-md:h-11"
        >
          {save.checking && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          Check the latest
        </Button>
      )}
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {save.refreshed ? 'Showing the latest. Your changes are still here.' : ''}
      </p>
    </>
  )
}
