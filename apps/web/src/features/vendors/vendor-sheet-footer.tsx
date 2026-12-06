import { LoaderCircleIcon } from 'lucide-react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { Button } from '@/components/ui/button'
import { SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { OFFLINE_SAVE_ERROR } from '@/lib/api-errors'

type Props = {
  error: unknown
  online: boolean
  pending: boolean
  /** Someone saved first: **Check the latest** loads it under this person's changes. */
  stale: boolean
  checking: boolean
  onCheck: () => void
  /** After Check the latest: what it did, and the fields both people changed. */
  refreshed: string[] | null
  onCancel: () => void
}

/** Why the vendor didn't save, Check the latest when someone saved first, and the buttons. */
export function VendorSheetFooter(p: Props) {
  return (
    <SheetFooter>
      <SaveErrorAlert error={p.stale ? null : p.error} />
      {p.stale && (
        <div role="alert" className="flex flex-col gap-2 text-sm">
          <p>{p.error instanceof Error ? p.error.message : 'Someone changed this vendor.'}</p>
          <Button
            type="button"
            variant="outline"
            disabled={p.checking}
            onClick={p.onCheck}
            className="self-start max-md:h-11"
          >
            {p.checking && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            Check the latest
          </Button>
        </div>
      )}
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {p.refreshed === null
          ? ''
          : p.refreshed.length === 0
            ? 'Showing the latest. Your changes are still here.'
            : `Showing the latest, with your changes. You both changed ${p.refreshed.join(', ')}: yours is shown, so check it before saving.`}
      </p>
      {!p.online && <p className="text-sm text-muted-foreground">{OFFLINE_SAVE_ERROR}</p>}
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" onClick={p.onCancel} className="max-md:h-11">
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={p.pending || p.checking || !p.online || p.stale}
          aria-busy={p.pending || undefined}
          className="max-md:h-11 max-md:flex-1"
        >
          {p.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          Save vendor
        </Button>
      </div>
    </SheetFooter>
  )
}
