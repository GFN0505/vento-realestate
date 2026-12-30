import { cn } from '@vento/ui/lib/utils'
import { ProcurementSteps } from '@/features/procurement/procurement-steps'
import { useDownloadNote } from '../taxes/use-credit-notes'
import type { billSteps } from './bill-steps'

const noteButton =
  'rounded-sm font-medium underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60'

/** The bill's steps; step 6, its one credit note, opens the PDF (as After payment's Download). */
export function BillSteps({ steps }: { steps: NonNullable<ReturnType<typeof billSteps>> }) {
  const pdf = useDownloadNote()
  const { note, ...rest } = steps
  return (
    <ProcurementSteps
      {...rest}
      renderLabel={(label, i) =>
        note && i === note.index ? (
          <>
            {/* Phones show the circles only: the PDF is under After payment there. */}
            <span className="sm:hidden">{label}</span>
            <button
              type="button"
              onClick={() => void pdf.download(note.id)}
              disabled={pdf.busy !== null}
              aria-busy={pdf.busy === note.id || undefined}
              aria-label={`${label}, download the credit note`}
              className={cn(noteButton, 'max-sm:hidden')}
            >
              {label}
            </button>
          </>
        ) : (
          label
        )
      }
    />
  )
}
