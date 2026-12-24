import { useQueryClient } from '@tanstack/react-query'
import { Link, useRouter } from '@tanstack/react-router'
import type { VendorDetail } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { client } from '@/lib/orpc'
import { focusFirstProblem } from './focus-problem'
import { focusOnOpen } from './open-focus'
import { VendorFieldsView } from './vendor-fields'
import { VendorSheetFooter } from './vendor-sheet-footer'
import type { VendorSheetProps } from './vendor-sheets-lazy'
import {
  blankVendor,
  createValues,
  type FieldRefusal,
  fieldRefusal,
  rebaseVendor,
  updateValues,
  type VendorFields,
  type VendorProblems,
  vendorFields,
} from './vendor-values'
import { invalidateVendors, vendorQuery } from './vendors-queries'

/**
 * Add vendor / Edit vendor (pattern: side sheet, `?sheet=new|edit`): kind, name, roles and
 * trades first, then contact, tax and terms. A name or RC number another vendor holds says so
 * beside the field, with **Open it**.
 */
export function VendorSheet({ open, vendor, onClose }: VendorSheetProps) {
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
        onOpenAutoFocus={focusOnOpen("input[id$='-name']")}
        title={vendor ? 'Edit vendor' : 'Add vendor'}
        description={vendor ? vendor.name : 'A supplier or contractor you buy from'}
      >
        {open && (
          <VendorForm key={vendor?.id ?? 'new'} vendor={vendor} guard={guard} onClose={onClose} />
        )}
      </SheetFrame>
    </Sheet>
  )
}

type FormProps = { vendor: VendorDetail | null; guard: Guard; onClose: () => void }

function VendorForm({ vendor, guard, onClose }: FormProps) {
  const id = useId()
  const queryClient = useQueryClient()
  const router = useRouter()
  const online = useOnline()
  // The vendor as this sheet last read it: an edit is sent against its version, never a newer
  // one the page refetched meanwhile (that would save over someone else's change unseen).
  const [base, setBase] = useState(vendor)
  const [initial, setInitial] = useState(() => (vendor ? vendorFields(vendor) : blankVendor()))
  const [stale, setStale] = useState(false)
  const [checking, setChecking] = useState(false)
  const [refreshed, setRefreshed] = useState<string[] | null>(null)
  const [fields, setFields] = useState<VendorFields>(initial)
  const [problems, setProblems] = useState<VendorProblems>({})
  const [refusal, setRefusal] = useState<FieldRefusal | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const dirty = JSON.stringify(fields) !== JSON.stringify(initial)
  const discard = useDiscard(dirty, guard, onClose)
  const set = (patch: Partial<VendorFields>) => setFields((f) => ({ ...f, ...patch }))

  function show(next: VendorProblems) {
    setProblems(next)
    focusFirstProblem(id, next)
  }

  /** The checked input, ready to send; edits send only what changed. */
  function prepare() {
    if (base) {
      const c = updateValues(initial, fields, base)
      return c.ok ? { ok: true as const, send: () => client.projects.vendors.update(c.input) } : c
    }
    const c = createValues(fields)
    return c.ok ? { ok: true as const, send: () => client.projects.vendors.create(c.input) } : c
  }

  async function submit() {
    const checked = prepare()
    setRefusal(null)
    setRefreshed(null)
    if (!checked.ok) return show(checked.problems)
    setProblems({})
    setError(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      const saved = await checked.send()
      queryClient.setQueryData(vendorQuery(saved.id).queryKey, saved)
      invalidateVendors(queryClient)
      discard.saved()
      onClose()
      if (base) toast.success('Vendor saved')
      else {
        toast.success(`${saved.name} added`, {
          action: {
            label: 'Open',
            onClick: () =>
              void router.navigate({ to: '/vendors/{-$vendorId}', params: { vendorId: saved.id } }),
          },
        })
      }
    } catch (caught) {
      const field = fieldRefusal(caught)
      if (field) {
        setRefusal(field)
        show({ [field.field]: field.message })
      } else {
        // Someone saved in between: nothing is sent again until this person has seen theirs.
        setStale(errorReason(caught) === 'stale')
        setError(caught)
      }
    } finally {
      setPending(false)
    }
  }

  /** Loads the latest vendor under this person's own changes (the BoQ item sheet's way). */
  async function checkLatest() {
    if (!base) return
    setChecking(true)
    try {
      const latest = await client.projects.vendors.get({ id: base.id })
      queryClient.setQueryData(vendorQuery(latest.id).queryKey, latest)
      const next = vendorFields(latest)
      const rebased = rebaseVendor(initial, fields, next)
      setFields(rebased.fields)
      setInitial(next)
      setBase(latest)
      setStale(false)
      setError(null)
      setRefreshed(rebased.both)
    } catch (caught) {
      setError(caught)
    } finally {
      setChecking(false)
    }
  }

  const openLink = (field: 'name' | 'rcNumber') =>
    refusal?.field === field && refusal.vendor ? (
      <Link
        to="/vendors/{-$vendorId}"
        params={{ vendorId: refusal.vendor.id }}
        replace
        onClick={discard.saved}
        className="font-semibold text-link underline-offset-4 hover:underline max-md:inline-block max-md:py-2"
      >
        Open it
      </Link>
    ) : null

  return (
    <>
      <form
        id={id}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        className="flex flex-1 flex-col gap-5"
      >
        <VendorFieldsView
          id={id}
          fields={fields}
          set={set}
          problems={problems}
          openLink={openLink}
        />
        <VendorSheetFooter
          error={error}
          online={online}
          pending={pending}
          stale={stale}
          checking={checking}
          onCheck={() => void checkLatest()}
          refreshed={refreshed}
          onCancel={discard.cancel}
        />
      </form>
      {discard.dialog}
    </>
  )
}
