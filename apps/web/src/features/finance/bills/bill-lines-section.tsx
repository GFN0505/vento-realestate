import {
  type BillDraft,
  Decimal,
  MAX_BILL_LINES,
  moneyText,
  type Unbilled,
  vatOnPoText,
  whtPrefill,
} from '@vento/shared'
import type { Dispatch, SetStateAction } from 'react'
import { AddLineMenu } from './add-line-menu'
import { BillLineBlock } from './bill-line-block'
import { type BillForm, type FormLine, freeLine, lineVat, vatAgainstPo } from './bill-values'

type Props = {
  id: string
  form: BillForm
  setForm: Dispatch<SetStateAction<BillForm>>
  draft: BillDraft
  goods: Unbilled | null
  vatRate: string | null
  noVatWords: string
  problems: Record<string, string>
  /** Accounting view: Account lines can pick from the chart. */
  accounts: boolean
}

/** Focus after Add line (the new line's first field) or Remove (Add line itself). */
function focusIn(formId: string, target: 'last' | 'add') {
  requestAnimationFrame(() => {
    const form = document.getElementById(formId)
    const el =
      target === 'add'
        ? form?.querySelector<HTMLElement>('[data-add-line]')
        : form
            ?.querySelector('ol > li:last-child')
            ?.querySelector<HTMLElement>('input:enabled, select:enabled, textarea:enabled')
    el?.focus()
  })
}

/** The bill's lines, **Add line**, and the amber VAT-against-the-PO line (rule 7). */
export function BillLinesSection({
  id,
  form,
  setForm,
  draft,
  goods,
  vatRate,
  noVatWords,
  problems,
  accounts,
}: Props) {
  const vendor = draft.vendor
  if (!vendor) return null
  const onBill = new Set(form.lines.map((l) => l.purchaseOrderLineId))
  const removedPo = (goods?.lines ?? []).filter(
    (l) => !onBill.has(l.purchaseOrderLineId) && new Decimal(l.available).gt(0),
  )
  const oldBooks =
    draft.oldBooksBalance && new Decimal(draft.oldBooksBalance).gt(0) ? draft.oldBooksBalance : null
  const vatPo = vatAgainstPo(form, vatRate, goods)
  const patch = (key: string, change: Partial<FormLine>) =>
    setForm((f) => ({ ...f, lines: f.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) }))
  return (
    <section aria-labelledby={`${id}-lines`} className="flex flex-col gap-3">
      <h2
        id={`${id}-lines`}
        tabIndex={-1}
        className="font-heading font-semibold text-[15px] outline-hidden"
      >
        Lines
      </h2>
      {problems.lines && (
        <p role="alert" className="text-destructive text-xs">
          {problems.lines}
        </p>
      )}
      <ol className="flex flex-col gap-3">
        {form.lines.map((line, index) => (
          <BillLineBlock
            key={line.key}
            formId={id}
            index={index}
            line={line}
            entityId={draft.entityId}
            poLine={
              goods?.lines.find((p) => p.purchaseOrderLineId === line.purchaseOrderLineId) ?? null
            }
            vatRate={vatRate}
            vatAmount={lineVat(line, vatRate)}
            noVatWords={noVatWords}
            oldBooks={oldBooks}
            problems={problems}
            onLine={(change) => patch(line.key, change)}
            onRemove={
              form.lines.length > 1
                ? () => {
                    setForm((f) => ({ ...f, lines: f.lines.filter((l) => l.key !== line.key) }))
                    focusIn(id, 'add')
                  }
                : null
            }
          />
        ))}
      </ol>
      {vatPo && (
        <p className="font-semibold text-status-amber-fg text-xs tabular-nums">
          VAT on this bill {moneyText(vatPo.bill, 'NGN')} · {vatOnPoText(vatPo.po)}
        </p>
      )}
      <AddLineMenu
        poLines={removedPo}
        poReference={goods?.purchaseOrder.reference ?? null}
        accounts={accounts}
        oldBooks={oldBooks !== null && !form.lines.some((l) => l.kind === 'old_books')}
        disabled={form.lines.length >= MAX_BILL_LINES}
        onAdded={() => focusIn(id, 'last')}
        onAdd={(add) => {
          setForm((f) => {
            if (add.kind !== 'po') {
              const line = freeLine(add.kind, vendor, goods?.purchaseOrder.project.id ?? '')
              return { ...f, lines: [...f.lines, line] }
            }
            const line: FormLine = {
              ...freeLine('project', vendor),
              kind: 'po',
              purchaseOrderLineId: add.line.purchaseOrderLineId,
              quantity: new Decimal(add.line.available).toString(),
              rate: new Decimal(add.line.rate).toFixed(2),
              whtCategory: whtPrefill({ kind: 'po', poLineKind: add.line.kind }, vendor),
            }
            return { ...f, lines: [...f.lines, line] }
          })
        }}
      />
    </section>
  )
}
