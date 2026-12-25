import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon } from 'lucide-react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'

type Props = {
  pending: boolean
  error: unknown
  label: string
  onCancel: () => void
  /** Rename with nothing changed has nothing to save. */
  disabled?: boolean
}

/** The sheet's foot: the save error, Cancel and the main button (sticky on phones). */
export function SheetActions({ pending, error, label, onCancel, disabled = false }: Props) {
  const online = useOnline()
  return (
    <SheetFooter>
      <SaveErrorAlert error={error} />
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} className="max-md:h-11">
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={pending || !online || disabled}
          aria-busy={pending || undefined}
          title={online ? undefined : "You're offline. Save when you're back online."}
          className="max-md:h-11 max-md:flex-1"
        >
          {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {label}
        </Button>
      </div>
    </SheetFooter>
  )
}
