import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon } from 'lucide-react'
import { SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { ItemSaveProblem } from './item-save-problem'
import type { ItemSave } from './use-item-save'

export type Pressed = 'save' | 'another' | 'remove'

type Props = {
  save: ItemSave
  projectId: string
  /** Which button was pressed, so its own spinner turns (N5). */
  pressed: Pressed
  adding: boolean
  /** ⋯ Remove item: an existing item, for those who may edit. */
  canRemove: boolean
  /** Nothing to save: an existing item with no change, or one waiting for approval. */
  saveOff: boolean
  /** Why Save item is off, read with it. */
  describedBy: string | undefined
  /** A change to this item waits for approval: nothing here can change meanwhile. */
  waiting: boolean
  onCheck: () => void
  onRemove: () => void
  onCancel: () => void
  onAnother: () => void
}

/** The item sheet's footer: why it didn't save, then Remove · Cancel · Save (and add another). */
export function ItemFormFooter({
  save,
  projectId,
  pressed,
  adding,
  canRemove,
  saveOff,
  describedBy,
  waiting,
  onCheck,
  onRemove,
  onCancel,
  onAnother,
}: Props) {
  const online = useOnline()
  const busy = save.pending || save.checking
  const spin = (which: Pressed) =>
    save.pending && pressed === which && <LoaderCircleIcon aria-hidden className="animate-spin" />
  return (
    <SheetFooter>
      <ItemSaveProblem save={save} projectId={projectId} waiting={waiting} onCheck={onCheck} />
      {!online && <p className="text-sm text-muted-foreground">{OFFLINE_SAVE_ERROR}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {canRemove && (
          <Button
            type="button"
            variant="ghost"
            disabled={busy || !online || waiting}
            onClick={onRemove}
            className="text-destructive max-md:h-11"
          >
            {spin('remove')}
            Remove item
          </Button>
        )}
        <span className="flex-1" />
        <Button type="button" variant="ghost" onClick={onCancel} className="max-md:h-11">
          Cancel
        </Button>
        {adding && (
          <Button
            type="button"
            variant="outline"
            disabled={busy || !online}
            onClick={onAnother}
            className="max-md:h-11"
          >
            {spin('another')}
            Save and add another
          </Button>
        )}
        <Button
          type="submit"
          aria-describedby={describedBy}
          disabled={busy || !online || saveOff}
          className="max-md:h-11 max-md:flex-1"
        >
          {spin('save')}
          Save item
        </Button>
      </div>
    </SheetFooter>
  )
}
