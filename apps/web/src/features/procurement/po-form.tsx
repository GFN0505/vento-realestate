import {
  addDays,
  type BoqItemRow,
  type PoDetail,
  type ProjectDetail,
  type RequestRow,
} from '@vento/shared'
import { apiErrorMessage, errorReason } from '@vento/ui/lib/api-errors'
import { todayInLagos } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { useId, useState } from 'react'
import { flushSync } from 'react-dom'
import { UnsavedChangesDialog } from '@/components/unsaved-changes-dialog'
import { SendForApprovalSheet } from '@/features/approvals/send/send-for-approval-sheet'
import { useUnsavedGuard } from '@/lib/use-unsaved-guard'
import { PoDeliveryFields } from './po-delivery-fields'
import { PoFormFooter } from './po-form-footer'
import { createInput, type PoProblems, updateInput } from './po-input'
import { PoLinesSection, workingPhase } from './po-lines-section'
import { poRoute } from './po-route'
import { PoTotals } from './po-totals'
import {
  type PoForm as PoFormValues,
  type PoVendor,
  poForm,
  requestLines,
  sameForm,
  typedLine,
} from './po-values'
import { PoVendorField } from './po-vendor-field'
import { ProcurementSteps } from './procurement-steps'
import { usePoDefaults } from './use-po-defaults'
import { fieldOfRefusal, type SaveIntent, usePoSave } from './use-po-save'

type Props = {
  project: ProjectDetail
  po: PoDetail | undefined
  request: RequestRow | null
  pickedLines: string[] | null
  items: ReadonlyMap<string, BoqItemRow>
  vendor: PoVendor | null
  /** Someone saved the draft first: read it again and start the form from theirs. */
  onReload?: () => void
}

function startForm({ project, po, request, pickedLines, items, vendor }: Props): PoFormValues {
  if (po && vendor) return poForm(po, vendor)
  const phase = workingPhase(project)
  const lines = request ? requestLines(request, pickedLines, items, phase) : []
  const today = todayInLagos()
  return {
    vendor,
    deliverBy: request && request.neededBy >= today ? request.neededBy : addDays(today, 7),
    areaId: request?.area?.id ?? null,
    siteContactName: null,
    siteContactPhone: null,
    paymentTerms: null,
    lines: lines.length > 0 ? lines : [typedLine(phase)],
  }
}

/**
 * The purchase order form (board POCreate): the vendor (best recent price first), the lines
 * priced from that vendor's last rate, the library or the BoQ, delivery and terms, the totals
 * with who approves them; **Save draft** and **Send for approval** / **Issue PO**. Phones: line
 * blocks and a sticky primary. Leaving with changes asks first.
 */
export function PoForm(props: Props) {
  const { project, po, onReload } = props
  const id = useId()
  const navigate = poRoute.useNavigate()
  const [initial] = useState(() => startForm(props))
  const [form, setForm] = useState(initial)
  const [problems, setProblems] = useState<PoProblems>({})
  const [released, setReleased] = useState(false)
  const dirty = !released && !sameForm(form, initial)
  const guard = useUnsavedGuard(dirty)

  const d = usePoDefaults(project.id, po, form)
  const { defaults, totals, approval } = d

  const save = usePoSave(
    (saved) => {
      flushSync(() => setReleased(true))
      void navigate({
        to: '/purchase-orders/$poId',
        params: { poId: saved.id },
        search: {},
        replace: true,
      })
    },
    // The draft as this form knows it, taken once: a background refetch never moves its version.
    po ? { id: po.id, version: po.version } : null,
  )
  const reason = errorReason(save.error)
  const stale = reason === 'stale'
  const refusal = fieldOfRefusal(reason)

  const set = (patch: Partial<PoFormValues>) => setForm((f) => ({ ...f, ...patch }))

  function submit(intent: SaveIntent) {
    if (d.fetching) return
    save.save(intent, (base) => {
      const parsed = base
        ? updateInput(base, form, defaults)
        : createInput(project.id, form, defaults)
      if (!parsed.ok) {
        setProblems(parsed.problems)
        requestAnimationFrame(() =>
          document.querySelector<HTMLElement>(`#${CSS.escape(id)} [aria-invalid="true"]`)?.focus(),
        )
        return null
      }
      setProblems({})
      return 'id' in parsed.input ? { update: parsed.input } : { create: parsed.input }
    })
  }

  const section = 'flex flex-col gap-4 rounded-[10px] border bg-card p-4 sm:p-5'
  const heading = 'font-heading font-semibold text-[15px]'
  return (
    <>
      <ProcurementSteps current={1} done={props.request ? 1 : 0} />
      <form
        id={id}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          submit('send')
        }}
        className="flex flex-col gap-4"
      >
        <section aria-labelledby={`${id}-vendor-title`} className={section}>
          <h2 id={`${id}-vendor-title`} className={heading}>
            Vendor
          </h2>
          <PoVendorField
            id={`${id}-vendor`}
            vendor={form.vendor}
            onVendor={(vendor) => set({ vendor, paymentTerms: null })}
            suggested={d.vendors}
            materialIds={form.lines.flatMap((l) => (l.materialId ? [l.materialId] : []))}
            problem={
              problems.vendor ?? (refusal === 'vendor' ? errorMessage(save.error) : undefined)
            }
          />
        </section>
        <PoLinesSection
          id={id}
          project={project}
          lines={form.lines}
          defaults={defaults}
          vendor={form.vendor}
          problems={problems}
          onLines={(next) => setForm((f) => ({ ...f, lines: next(f.lines) }))}
        />
        <section aria-labelledby={`${id}-delivery-title`} className={section}>
          <h2 id={`${id}-delivery-title`} className={heading}>
            Delivery and terms
          </h2>
          <PoDeliveryFields
            id={id}
            project={project}
            form={form}
            defaults={defaults}
            problems={problems}
            dateRefused={refusal === 'deliverBy' ? errorMessage(save.error) : undefined}
            set={set}
          />
        </section>
        <section aria-labelledby={`${id}-totals-title`} className={section}>
          <h2 id={`${id}-totals-title`} className={heading}>
            Total
          </h2>
          <PoTotals
            subtotal={totals.subtotal}
            vat={
              d.vatRate && totals.vatAmount ? { rate: d.vatRate, amount: totals.vatAmount } : null
            }
            vatOnSave={d.vatOnSave}
            total={totals.total}
            approval={approval}
          />
        </section>
        {stale && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-status-amber-border bg-status-amber-bg px-3.5 py-3 text-[13px]"
          >
            <span>
              Someone saved this draft after you opened it. Load their changes, then make yours
              again.
            </span>
            {onReload && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onReload}
                className="max-md:h-11"
              >
                Load their changes
              </Button>
            )}
          </div>
        )}
        <PoFormFooter
          pending={save.pending}
          error={refusal || stale ? null : save.error}
          primary={d.needed ? 'Send for approval' : 'Issue PO'}
          blocked={approval?.blocked === true}
          checking={d.fetching}
          onDraft={() => submit('draft')}
        />
      </form>
      <UnsavedChangesDialog guard={guard} title="Leave this purchase order?">
        {po
          ? "Your changes to the draft aren't saved yet."
          : "This purchase order isn't saved yet."}
      </UnsavedChangesDialog>
      <SendForApprovalSheet
        open={save.asking !== null}
        onOpenChange={(next) => !next && save.stopAsking()}
        summary={
          save.asking && (
            <p className="font-semibold">
              {save.asking.po.reference} · {save.asking.po.vendor.name}
            </p>
          )
        }
        chain={save.asking?.chain ?? null}
        blocked={save.asking?.blocked ?? null}
        pending={save.sending}
        error={save.sendError}
        onSend={save.sendWithReason}
      />
    </>
  )
}

const errorMessage = (error: unknown) => (error ? apiErrorMessage(error) : undefined)
