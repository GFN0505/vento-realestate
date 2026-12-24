import { useQuery, useQueryClient } from '@tanstack/react-query'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { todayInLagos } from '@vento/ui/lib/format'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { Sheet } from '@vento/ui/ui/sheet'
import { Textarea } from '@vento/ui/ui/textarea'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { MoneyInput } from '@/components/money-input'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { VendorPicker } from '@/features/vendors/vendor-picker'
import { invalidateVendors } from '@/features/vendors/vendors-queries'
import { client } from '@/lib/orpc'
import { MaterialPicker } from './material-picker'
import { blankQuote, type QuoteFields, type QuoteProblems, quoteInput } from './quote-values'
import { invalidateRates, materialQuery } from './rates-queries'
import type { QuoteSheetProps } from './rates-sheets-lazy'
import { naira } from './rates-words'

/**
 * Add quote (pattern: side sheet, `?sheet=quote`): material (or a new one inline), rate, date
 * (today, never later) and supplier; blank supplier is a price checked by hand ("Entered").
 * A quote never changes a BoQ: the BoQ shows it beside its own rate.
 */
export function QuoteSheet({ open, presetId, onClose }: QuoteSheetProps) {
  const height = useVisualViewportHeight(open)
  const guard: Guard = useRef(null)
  const preset = useQuery({ ...materialQuery(presetId ?? ''), enabled: open && Boolean(presetId) })
  const ready = !presetId || preset.data !== undefined || preset.isError
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        onClose()
      }}
    >
      <SheetFrame
        height={height}
        title="Add quote"
        description="A dated price for the rates library"
      >
        {open && ready && (
          <QuoteForm
            key={presetId ?? 'any'}
            preset={preset.data && !preset.data.archivedAt ? preset.data : null}
            guard={guard}
            onClose={onClose}
          />
        )}
      </SheetFrame>
    </Sheet>
  )
}

type FormProps = {
  preset: { id: string; name: string; unit: string } | null
  guard: Guard
  onClose: () => void
}

function QuoteForm({ preset, guard, onClose }: FormProps) {
  const id = useId()
  const queryClient = useQueryClient()
  const online = useOnline()
  // With procurement, the supplier can be a vendor from the vendors list (slice 4).
  const vendors = useEffectiveAccess().features.has('projects.procurement')
  const today = todayInLagos()
  const [initial] = useState(() =>
    blankQuote(today, preset && { id: preset.id, name: preset.name, unit: preset.unit }),
  )
  const [fields, setFields] = useState<QuoteFields>(initial)
  const [problems, setProblems] = useState<QuoteProblems>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const dirty = JSON.stringify(fields) !== JSON.stringify(initial)
  const discard = useDiscard(dirty, guard, onClose)
  const set = (patch: Partial<QuoteFields>) => setFields((f) => ({ ...f, ...patch }))

  async function submit() {
    const parsed = quoteInput(fields)
    if (!parsed.ok) {
      setProblems(parsed.problems)
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`#${CSS.escape(id)} [aria-invalid="true"]`)?.focus(),
      )
      return
    }
    setProblems({})
    setError(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      await client.projects.rates.add(parsed.input)
      invalidateRates(queryClient)
      // A vendor's latest prices come with it in the pickers.
      if (parsed.input.vendorId) invalidateVendors(queryClient)
      toast.success(`Quote saved · ${fields.material?.name} ${naira(parsed.input.rate)}`)
      discard.saved()
      onClose()
    } catch (caught) {
      setError(caught)
    } finally {
      setPending(false)
    }
  }

  const unit = fields.material?.unit
  return (
    <>
      <form
        id={id}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        className="flex flex-1 flex-col gap-4"
      >
        <Field data-invalid={!!problems.material}>
          <FieldLabel htmlFor={`${id}-material`}>Material</FieldLabel>
          <MaterialPicker
            id={`${id}-material`}
            value={fields.material}
            onChange={(material) => set({ material })}
            canCreate
            invalid={!!problems.material}
            placeholder="Cement 42.5R"
          />
          <FieldError>{problems.material}</FieldError>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2 sm:gap-3.5">
          <Field data-invalid={!!problems.rate}>
            <FieldLabel htmlFor={`${id}-rate`}>Rate{unit ? ` per ${unit}` : ''}</FieldLabel>
            <MoneyInput
              id={`${id}-rate`}
              name="rate"
              value={fields.rate}
              placeholder="9,800"
              aria-invalid={!!problems.rate}
              onChange={(rate) => set({ rate })}
            />
            <FieldError>{problems.rate}</FieldError>
          </Field>
          <Field data-invalid={!!problems.rateOn}>
            <FieldLabel htmlFor={`${id}-date`}>Date</FieldLabel>
            <Input
              id={`${id}-date`}
              type="date"
              value={fields.rateOn}
              max={today}
              aria-invalid={!!problems.rateOn}
              className="tabular-nums"
              onChange={(e) => set({ rateOn: e.target.value })}
            />
            <FieldError>{problems.rateOn}</FieldError>
          </Field>
        </div>
        <Field data-invalid={!!(problems.supplierName || problems.vendor)}>
          <FieldLabel htmlFor={`${id}-supplier`}>Supplier (optional)</FieldLabel>
          {vendors ? (
            <VendorPicker
              id={`${id}-supplier`}
              text={fields.supplierName}
              onText={(supplierName) => set({ supplierName })}
              vendor={fields.vendor}
              onVendor={(vendor) => set({ vendor })}
              invalid={!!(problems.supplierName || problems.vendor)}
              placeholder="BUA Distributors Ltd"
            />
          ) : (
            <Input
              id={`${id}-supplier`}
              name="organization"
              autoComplete="organization"
              value={fields.supplierName}
              placeholder="BUA Distributors"
              aria-invalid={!!problems.supplierName}
              onChange={(e) => set({ supplierName: e.target.value })}
            />
          )}
          <FieldDescription>
            {vendors
              ? 'Pick a vendor or type a name.'
              : "Leave blank for a price you've checked yourself."}
          </FieldDescription>
          <FieldError>{problems.supplierName ?? problems.vendor}</FieldError>
        </Field>
        <Field data-invalid={!!problems.note}>
          <FieldLabel htmlFor={`${id}-note`}>Note</FieldLabel>
          <Textarea
            id={`${id}-note`}
            rows={2}
            value={fields.note}
            placeholder="Optional. Delivered to site, valid for 14 days"
            aria-invalid={!!problems.note}
            onChange={(e) => set({ note: e.target.value })}
          />
          <FieldError>{problems.note}</FieldError>
        </Field>
        <SheetFooter>
          <SaveErrorAlert error={error} />
          {!online && <p className="text-sm text-muted-foreground">{OFFLINE_SAVE_ERROR}</p>}
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" onClick={discard.cancel} className="max-md:h-11">
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={pending || !online}
              className="max-md:h-11 max-md:flex-1"
            >
              {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              Save quote
            </Button>
          </div>
        </SheetFooter>
      </form>
      {discard.dialog}
    </>
  )
}
