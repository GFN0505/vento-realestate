import { GavelIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * ⌘K's *Add encumbrance…* from outside a parcel lands here: one quiet line says what to do, and
 * the chosen row opens its Add encumbrance. **Cancel** goes back to the plain list.
 */
export function PickParcelHint({ onCancel }: { onCancel: () => void }) {
  return (
    <div
      role="status"
      className="-mt-1 flex items-center gap-3 rounded-[10px] border border-brand/30 bg-highlight px-3.5 py-2.5 text-[13px]"
    >
      <GavelIcon aria-hidden className="size-4 shrink-0 text-link" />
      <span className="min-w-0 flex-1">Choose the parcel to add an encumbrance to.</span>
      <Button variant="ghost" size="sm" onClick={onCancel} className="max-md:h-11">
        Cancel
      </Button>
    </div>
  )
}
