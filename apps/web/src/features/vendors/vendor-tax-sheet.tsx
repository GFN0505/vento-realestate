import { useQueryClient } from '@tanstack/react-query'
import { VENDOR_TAX_STALE_MESSAGE, type VendorTaxDetails } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { dataString, errorReason } from '@vento/ui/lib/error-data'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { vendorTaxQuery } from '@/features/finance/bills/bills-queries'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { client, orpc } from '@/lib/orpc'
import { focusOnOpen } from './open-focus'
import { VendorSheetFooter } from './vendor-sheet-footer'
import type { VendorTaxSheetProps } from './vendor-sheets-lazy'
import { VendorTaxFields } from './vendor-tax-fields'
import {
  type TaxFields,
  type TaxProblems,
  taxDirty,
  taxFields,
  taxInput,
} from './vendor-tax-values'

/**
 * Edit tax details (pattern: side sheet, `?sheet=tax`; no board): where the vendor lives, a
 * company's declaration that it's a small company (with the day) and, for a person, their NIN
 * or Tax ID. A company's TIN is on its
 * contact. The number typed here goes in the POST body only and is cleared once saved (0081).
 */
export function VendorTaxSheet({ open, details, onClose }: VendorTaxSheetProps) {
  const height = useVisualViewportHeight(open)
  const guard: Guard = useRef(null)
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
        onOpenAutoFocus={focusOnOpen('button[role="switch"]')}
        onCloseAutoFocus={(event) => {
          // Back to Edit tax details: the sheet opens from the address, not from a trigger.
          const edit = document.querySelector<HTMLElement>('[data-vendor-tax-edit]')
          if (!edit) return
          event.preventDefault()
          edit.focus()
        }}
        title="Tax details"
        description={details?.name ?? 'For withholding tax on their bills'}
      >
        {open && details && (
          <TaxForm key={details.vendorId} details={details} guard={guard} onClose={onClose} />
        )}
        {open && !details && (
          // The card's read is still on its way: the fields' shape, so nothing jumps.
          <div aria-hidden className="flex flex-col gap-5">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        )}
      </SheetFrame>
    </Sheet>
  )
}

/** A refusal that belongs beside a field: the state, the declared day, or the typed number. */
function refusedField(error: unknown): 'state' | 'declaredOn' | 'number' | null {
  if (errorReason(error) === 'declared_on_required') return 'declaredOn'
  const field = dataString(error, 'field')
  return field === 'state' ? 'state' : field === 'taxId' ? 'number' : null
}

function TaxForm({
  details,
  guard,
  onClose,
}: {
  details: VendorTaxDetails
  guard: Guard
  onClose: () => void
}) {
  const id = useId()
  const queryClient = useQueryClient()
  const online = useOnline()
  const [base, setBase] = useState(details)
  const [initial, setInitial] = useState(() => taxFields(details))
  const [fields, setFields] = useState<TaxFields>(initial)
  const [problems, setProblems] = useState<TaxProblems>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const [checking, setChecking] = useState(false)
  const [refreshed, setRefreshed] = useState<string[] | null>(null)
  const stale = errorReason(error) === 'stale'
  const discard = useDiscard(taxDirty(initial, fields), guard, onClose)
  const set = (patch: Partial<TaxFields>) => setFields((f) => ({ ...f, ...patch }))

  async function submit() {
    const checked = taxInput(base, fields)
    setRefreshed(null)
    if (!checked.ok) {
      setProblems(checked.problems)
      const first = checked.problems.state
        ? 'state'
        : checked.problems.declaredOn
          ? 'declaredOn'
          : 'number'
      requestAnimationFrame(() => document.getElementById(`${id}-${first}`)?.focus())
      return
    }
    setProblems({})
    setError(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      const saved = await client.finance.vendorTax.update(checked.input)
      // The typed number goes nowhere else: not the cache, not the address, not a toast.
      setFields((f) => ({ ...f, number: '' }))
      queryClient.setQueryData(vendorTaxQuery(saved.vendorId).queryKey, saved)
      // Bills' vendor lines and WHT previews read these details.
      void queryClient.invalidateQueries({ queryKey: orpc.finance.bills.key() })
      discard.saved()
      onClose()
      toast.success('Tax details saved')
    } catch (caught) {
      const at = refusedField(caught)
      if (at) {
        setProblems({ [at]: apiErrorMessage(caught) })
        requestAnimationFrame(() => document.getElementById(`${id}-${at}`)?.focus())
      } else setError(caught)
    } finally {
      setPending(false)
    }
  }

  /** Someone saved first: their details under this person's own changes. */
  async function checkLatest() {
    setChecking(true)
    try {
      const latest = await client.finance.vendorTax.get({ vendorId: base.vendorId })
      const next = taxFields(latest)
      const both = (['resident', 'state', 'smallBusiness'] as const).filter(
        (k) => fields[k] !== initial[k] && next[k] !== initial[k],
      )
      setFields((f) => ({
        ...next,
        ...(f.resident !== initial.resident && { resident: f.resident }),
        ...(f.state !== initial.state && { state: f.state }),
        ...(f.smallBusiness !== initial.smallBusiness && { smallBusiness: f.smallBusiness }),
        ...(f.declaredOn !== initial.declaredOn && { declaredOn: f.declaredOn }),
        taxId: f.taxId,
        form: f.form,
        number: f.number,
      }))
      setInitial(next)
      setBase(latest)
      setError(null)
      setRefreshed(
        both.map((k) =>
          k === 'smallBusiness'
            ? 'declared a small company'
            : k === 'resident'
              ? 'where they live'
              : 'state',
        ),
      )
    } catch (caught) {
      setError(caught)
    } finally {
      setChecking(false)
    }
  }

  return (
    <>
      <form
        id={id}
        noValidate
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        className="flex flex-1 flex-col gap-5"
      >
        <VendorTaxFields id={id} details={base} fields={fields} set={set} problems={problems} />
        <VendorSheetFooter
          error={stale ? new Error(VENDOR_TAX_STALE_MESSAGE) : error}
          online={online}
          pending={pending}
          stale={stale}
          checking={checking}
          onCheck={() => void checkLatest()}
          refreshed={refreshed}
          onCancel={discard.cancel}
          label="Save tax details"
        />
      </form>
      {discard.dialog}
    </>
  )
}
