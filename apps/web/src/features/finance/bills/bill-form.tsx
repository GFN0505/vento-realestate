import type { Bill, BillDraft, Unbilled, VendorTaxSummary } from '@vento/shared'
import { apiErrorMessage, errorReason } from '@vento/ui/lib/api-errors'
import { useOnline } from '@vento/ui/lib/connection'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { useEffect, useId, useState } from 'react'
import { flushSync } from 'react-dom'
import { UnsavedChangesDialog } from '@/components/unsaved-changes-dialog'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { useFileUpload } from '@/lib/upload/use-file-upload'
import { useReturnFocus } from '@/lib/use-return-focus'
import { useUnsavedGuard } from '@/lib/use-unsaved-guard'
import { canOpenAccounting } from '../accounting/accounting-nav'
import { BillFooter, type SaveIntent } from './bill-footer'
import { BillFrom, StaleDraftAlert, VatMissingAlert } from './bill-form-parts'
import { changeBillInput, createBillInput, refusalKey } from './bill-input'
import { BillInvoiceFields } from './bill-invoice-fields'
import { BillLinesSection } from './bill-lines-section'
import { emptyForm, footerOf, formFromBill, freeLine, poLines, sameForm } from './bill-values'
import { billsRoute } from './bills-route'
import { BILLS_COPY } from './bills-words'
import { useBillSave } from './use-bill-save'
import { useBillVat } from './use-bill-vat'

type Props = {
  draft: BillDraft
  vendor: VendorTaxSummary
  /** The PO's goods received and not billed (leaving this draft's own takes out), or none. */
  goods: Unbilled | null
  bill?: Bill
  /** Just picked where the lines come from: focus starts on the first line. */
  focusLines?: boolean
  /** New bill only: back to the vendor and PO steps. */
  onChangeStart: (() => void) | null
  onReload?: () => void
}

const section = 'flex flex-col gap-4 rounded-[10px] border bg-card p-4 sm:p-5'
const heading = 'font-heading font-semibold text-[15px]'

/**
 * The bill's form (POCreate's pattern): the vendor and PO it's from, the lines with their VAT
 * and WHT category, the invoice with its dates, total and file, and the footer checking the lines
 * against the invoice total as it's typed. **Save draft** and **Send for approval**. Leaving with
 * changes asks first; what was typed survives refusals and lost connections.
 */
export function BillForm({
  draft,
  vendor,
  goods,
  bill,
  focusLines = false,
  onChangeStart,
  onReload,
}: Props) {
  const id = useId()
  const online = useOnline()
  const navigate = billsRoute.useNavigate()
  const access = useEffectiveAccess()
  const [initial] = useState(() =>
    bill
      ? formFromBill(bill)
      : {
          ...emptyForm(draft.billDate),
          purchaseOrderId: goods?.purchaseOrder.id ?? null,
          lines: goods ? poLines(goods.lines, vendor) : [freeLine('project', vendor)],
        },
  )
  const [form, setForm] = useState(initial)
  useEffect(() => {
    // A field on a mouse or trackpad; on a phone the Lines heading, so no keyboard pops up.
    if (!focusLines) return
    const lines = document.getElementById(`${id}-lines`)
    const field = document
      .getElementById(id)
      ?.querySelector<HTMLElement>('ol input:enabled, ol select:enabled')
    ;(hasFinePointer() ? (field ?? lines) : lines)?.focus()
  }, [focusLines, id])
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [released, setReleased] = useState(false)
  const uploads = useFileUpload({ purpose: 'vendor_invoice' })
  const dirty = !released && (!sameForm(form, initial) || uploads.items.length > 0)
  const guard = useUnsavedGuard(dirty)
  const vat = useBillVat(draft, vendor, bill, form.billDate)
  const vatRate = vat.rate
  const books = { ledgerStartOn: draft.ledgerStartOn, lockedThrough: draft.lockedThrough }
  const invoiceFileId = uploads.done[0]?.fileId ?? bill?.invoiceFile?.id ?? null

  /** To the saved bill; Send for approval opens there (`?sheet=send`), on the saved draft. */
  const leave = (to: { id: string }, intent: SaveIntent) => {
    flushSync(() => setReleased(true))
    void navigate({
      to: '/finance/bills/{-$billId}',
      params: { billId: to.id },
      search: (prev) => ({
        entity: (prev as { entity?: string }).entity,
        ...(intent === 'send' && { sheet: 'send' as const }),
      }),
      replace: true,
    })
  }
  const save = useBillSave(bill ? { id: bill.id, version: bill.version } : null, (saved, intent) =>
    leave(saved, intent),
  )
  // Keep editing on the leave guard: back to where they were, or the first field.
  useReturnFocus(
    guard.asking,
    () =>
      document.getElementById(id)?.querySelector<HTMLElement>('input, select, textarea') ?? null,
  )
  const reason = errorReason(save.error)
  const stale = reason === 'stale'
  const refused = refusalKey(save.error)
  const shown = refused ? { ...problems, [refused]: apiErrorMessage(save.error) } : problems

  const ctx = {
    vendorId: vendor.id,
    vatRegistered: vendor.vatRegistered,
    vatRate,
    poLines: goods?.lines ?? [],
    poReference: goods?.purchaseOrder.reference ?? null,
    invoiceFileId,
  }
  /** Shows the problems and moves to the first; the save stops. */
  const refuse = (found: Record<string, string>) => {
    setProblems(found)
    requestAnimationFrame(() =>
      document.getElementById(id)?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
    )
    return null
  }

  function submit(intent: SaveIntent) {
    save.save(intent, (base) => {
      if (base) {
        const parsed = changeBillInput(base, form, ctx)
        if (!parsed.ok) return refuse(parsed.problems)
        setProblems({})
        return { update: parsed.input }
      }
      const parsed = createBillInput(draft.entityId, form, ctx)
      if (!parsed.ok) return refuse(parsed.problems)
      setProblems({})
      return { create: parsed.input }
    })
  }

  const sendOff =
    uploads.pendingCount > 0
      ? 'Wait for the invoice to finish uploading.'
      : invoiceFileId
        ? null
        : BILLS_COPY.attachFirst
  const came = bill?.cameBack && bill.cameBack.kind !== 'cancelled'
  return (
    <>
      <form
        id={id}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          submit('send')
        }}
        className="flex flex-col gap-4"
      >
        <BillFrom id={id} vendor={vendor} goods={goods} onChange={onChangeStart} />
        {vat.missing && <VatMissingAlert text={vat.missing} />}
        <BillLinesSection
          id={id}
          form={form}
          setForm={setForm}
          draft={draft}
          goods={goods}
          vatRate={vatRate}
          noVatWords={vat.noVatWords}
          problems={shown}
          accounts={canOpenAccounting(access)}
        />
        <section aria-labelledby={`${id}-invoice`} className={section}>
          <h2 id={`${id}-invoice`} className={heading}>
            Invoice
          </h2>
          <BillInvoiceFields
            id={id}
            form={form}
            books={books}
            problems={shown}
            set={(next) => setForm(next)}
            uploads={uploads}
            attached={bill?.invoiceFile ?? null}
            online={online}
          />
        </section>
        {stale && <StaleDraftAlert onReload={onReload} />}
        <BillFooter
          footer={footerOf(form, vatRate)}
          invoiceTotal={form.invoiceTotal}
          pending={save.pending}
          error={refused || stale ? null : save.error}
          sendOff={sendOff}
          sendLabel={came ? BILLS_COPY.sendAgain : BILLS_COPY.send}
          onDraft={() => submit('draft')}
        />
      </form>
      {/* Phones: the fixed footer holds the match line, a note and the buttons, so the form's
          last field scrolls clear of it. */}
      <div aria-hidden className="h-24 md:hidden" />
      <UnsavedChangesDialog guard={guard} title="Leave this bill?">
        {bill ? "Your changes to the draft aren't saved yet." : "This bill isn't saved yet."}
      </UnsavedChangesDialog>
    </>
  )
}
