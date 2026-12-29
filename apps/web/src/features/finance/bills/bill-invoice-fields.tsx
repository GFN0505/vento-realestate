import { BILL_NOTE_MAX, type Bill, billDateMovedText, INVOICE_NUMBER_MAX } from '@vento/shared'
import { todayInLagos } from '@vento/ui/lib/format'
import { Input } from '@vento/ui/ui/input'
import { Textarea } from '@vento/ui/ui/textarea'
import { FileTextIcon } from 'lucide-react'
import { FileDrop } from '@/components/file-drop'
import { MoneyInput } from '@/components/money-input'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import type { FileUploads } from '@/lib/upload/use-file-upload'
import { type BillForm, type BooksDays, withInvoiceDate } from './bill-values'

type Props = {
  id: string
  form: BillForm
  books: BooksDays
  problems: Record<string, string>
  set: (next: (f: BillForm) => BillForm) => void
  uploads: FileUploads
  /** The invoice already on the draft, until a new one replaces it. */
  attached: Bill['invoiceFile']
  online: boolean
}

/**
 * The invoice (plan §7, rule 2): number, the vendor's invoice date, the day it's booked (follows
 * the invoice date, or the first open day with the line saying why), the due date (invoice date +
 * 30 days), the total typed from the paper and **Attach invoice** (a PDF or a photo).
 */
export function BillInvoiceFields({
  id,
  form,
  books,
  problems,
  set,
  uploads,
  attached,
  online,
}: Props) {
  const today = todayInLagos()
  const p = (k: string) => problems[k]
  const moved = form.invoiceDate ? billDateMovedText(books, form.invoiceDate, form.billDate) : null
  const field = (k: string) => ({ id: `${id}-${k}`, label: '', error: p(k) })
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-2">
        <LabeledField {...field('invoiceNumber')} label="Invoice number">
          <Input
            id={`${id}-invoiceNumber`}
            name="invoiceNumber"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={INVOICE_NUMBER_MAX}
            value={form.invoiceNumber}
            placeholder="BUA-INV-55821"
            onChange={(e) => {
              const invoiceNumber = e.target.value
              set((f) => ({ ...f, invoiceNumber }))
            }}
            {...describedBy(`${id}-invoiceNumber`, p('invoiceNumber'))}
          />
        </LabeledField>
        <LabeledField
          {...field('invoiceTotal')}
          label="Invoice total, with VAT"
          hint="As printed on the invoice"
        >
          <MoneyInput
            id={`${id}-invoiceTotal`}
            name="invoiceTotal"
            value={form.invoiceTotal}
            onChange={(invoiceTotal) => set((f) => ({ ...f, invoiceTotal }))}
            {...describedBy(`${id}-invoiceTotal`, p('invoiceTotal'), true)}
          />
        </LabeledField>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <LabeledField {...field('invoiceDate')} label="Invoice date">
          <Input
            id={`${id}-invoiceDate`}
            name="invoiceDate"
            type="date"
            max={today}
            required
            value={form.invoiceDate}
            onChange={(e) => {
              const day = e.target.value
              set((f) => withInvoiceDate(f, day, books, today))
            }}
            {...describedBy(`${id}-invoiceDate`, p('invoiceDate'))}
          />
        </LabeledField>
        <LabeledField
          {...field('billDate')}
          label="Booked on"
          hint={moved ?? 'The day it goes in the books'}
        >
          <Input
            id={`${id}-billDate`}
            name="billDate"
            type="date"
            min={form.invoiceDate || undefined}
            max={today}
            required
            value={form.billDate}
            onChange={(e) => {
              const billDate = e.target.value
              set((f) => ({ ...f, billDate, billDateSet: true }))
            }}
            {...describedBy(`${id}-billDate`, p('billDate'), true)}
          />
        </LabeledField>
        <LabeledField {...field('dueDate')} label="Due date">
          <Input
            id={`${id}-dueDate`}
            name="dueDate"
            type="date"
            min={form.invoiceDate || undefined}
            required
            value={form.dueDate}
            onChange={(e) => {
              const dueDate = e.target.value
              set((f) => ({ ...f, dueDate, dueDateSet: true }))
            }}
            {...describedBy(`${id}-dueDate`, p('dueDate'))}
          />
        </LabeledField>
      </div>
      <div id={`${id}-invoiceFile`} tabIndex={-1} className="flex flex-col gap-1.5 outline-hidden">
        <span className="font-semibold text-[13px]">Invoice file</span>
        {attached && uploads.items.length === 0 && (
          <p className="flex items-center gap-1.5 text-[13px]">
            <FileTextIcon aria-hidden className="size-3.5 text-muted-foreground" />
            <span className="truncate">{attached.name}</span>
            <span className="text-muted-foreground"> · attached</span>
          </p>
        )}
        <FileDrop
          uploads={uploads}
          title={
            attached
              ? 'Replace the invoice: drop it here, or choose a file'
              : 'Attach invoice: drop it here, or choose a file'
          }
          hint="A PDF or a photo, up to 25 MB. Needed before it's sent for approval."
          multiple={false}
          takePhoto
          collapseWhenDone
          invalid={Boolean(p('invoiceFile'))}
          disabled={!online}
        />
        {p('invoiceFile') && (
          <p role="alert" className="text-destructive text-xs">
            {p('invoiceFile')}
          </p>
        )}
      </div>
      <LabeledField {...field('note')} label="Note (optional)">
        <Textarea
          id={`${id}-note`}
          name="note"
          rows={2}
          maxLength={BILL_NOTE_MAX}
          value={form.note}
          onChange={(e) => {
            const note = e.target.value
            set((f) => ({ ...f, note }))
          }}
          {...describedBy(`${id}-note`, p('note'))}
        />
      </LabeledField>
    </div>
  )
}
