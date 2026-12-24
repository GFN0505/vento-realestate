import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon } from 'lucide-react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'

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
  /** The save button's words (the buyer and KYC sheets share this footer). */
  label?: string
  /** A line above the buttons about what saving does ("Changing verified details …"). */
  note?: string | null
}

/** Why a save didn't go through, Check the latest when someone saved first, and the buttons. */
export function VendorSheetFooter(p: Props) {
  return (
    <SheetFooter>
      <SaveErrorAlert error={p.stale ? null : p.error} />
      {p.stale && (
        <div role="alert" className="flex flex-col gap-2 text-sm">
          <p>{p.error instanceof Error ? p.error.message : 'Someone else saved a change first.'}</p>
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
      {p.note && <p className="text-[13px] text-status-amber-fg">{p.note}</p>}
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
          {p.label ?? 'Save vendor'}
        </Button>
      </div>
    </SheetFooter>
  )
}
