import {
  BILL_LINE_DESCRIPTION_MAX,
  BILL_LINE_KIND_LABELS,
  Decimal,
  moneyText,
  OLD_BOOKS_MEMO,
  PHASE_LABELS,
  quantityWords,
  rateDiffersText,
  type UnbilledLine,
} from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Input } from '@vento/ui/ui/input'
import { XIcon } from 'lucide-react'
import { MoneyInput } from '@/components/money-input'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { AccountTarget, ProjectTarget } from './bill-line-target'
import { BillLineTax } from './bill-line-tax'
import { type FormLine, isMoney, lineAmount } from './bill-values'

type Props = {
  formId: string
  index: number
  line: FormLine
  entityId: string
  /** The PO line behind a `po` line, with what's received, billed, held and available. */
  poLine: UnbilledLine | null
  vatRate: string | null
  vatAmount: string
  noVatWords: string
  /** What is left on the company's accrued expenses (2110, 0080), shown on an old-books line. */
  oldBooks: string | null
  problems: Record<string, string>
  onLine: (patch: Partial<FormLine>) => void
  onRemove: (() => void) | null
}

/** "Received 2,000 · billed 1,200 · available 800" (plan §7). */
function stockLine(pl: UnbilledLine): string {
  const held = new Decimal(pl.held).isZero()
    ? ''
    : ` · held by other drafts ${quantityWords(pl.held)}`
  return `Received ${quantityWords(pl.received)} · billed ${quantityWords(pl.billed)}${held} · available ${quantityWords(pl.available)}`
}

/**
 * One line (the PO form's blocks): a PO line's quantity and rate against what's received and not
 * billed, with the amber price difference; a free line's target and amount; then its VAT and WHT
 * category. Two columns on phones, so nothing scrolls sideways.
 */
export function BillLineBlock(props: Props) {
  const { formId, index, line, poLine, problems, onLine, onRemove } = props
  const at = `${formId}-lines.${index}`
  const problem = (field: string) => problems[`lines.${index}.${field}`]
  const amount = lineAmount(line)
  const differs =
    line.kind === 'po' &&
    poLine &&
    isMoney(line.rate) &&
    !new Decimal(line.rate.trim()).eq(poLine.rate)
      ? rateDiffersText(line.rate.trim(), poLine.rate, poLine.unit)
      : null
  const name =
    line.kind === 'po'
      ? (poLine?.description ?? `Line ${index + 1}`)
      : line.description || BILL_LINE_KIND_LABELS[line.kind]
  return (
    <li
      aria-label={name}
      className="flex flex-col gap-3 rounded-[10px] border bg-card px-3.5 py-3 sm:px-4"
    >
      <div className="flex items-start gap-2">
        <p className="flex min-w-0 flex-1 flex-col pt-1">
          <span className="font-semibold text-sm">{name}</span>
          {/* The kind only under a name of its own ("Project cost" once, never twice). */}
          {(line.kind === 'po' ? poLine : line.description) && (
            <span className="text-muted-foreground text-xs tabular-nums">
              {line.kind === 'po' && poLine
                ? `${PHASE_LABELS[poLine.phase.phase]} · ${stockLine(poLine)}`
                : BILL_LINE_KIND_LABELS[line.kind]}
            </span>
          )}
        </p>
        {onRemove && (
          <button
            type="button"
            aria-label={`Remove ${name}`}
            onClick={onRemove}
            className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-hidden hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:size-11"
          >
            <XIcon aria-hidden className="size-4" />
          </button>
        )}
      </div>
      {line.kind === 'project' && (
        <ProjectTarget
          at={at}
          entityId={props.entityId}
          line={line}
          problem={problem}
          onLine={onLine}
        />
      )}
      {line.kind === 'account' && (
        <AccountTarget
          at={at}
          entityId={props.entityId}
          line={line}
          problem={problem}
          onLine={onLine}
        />
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        {line.kind === 'po' ? (
          <>
            <LabeledField
              id={`${at}-quantity`}
              label={`Quantity${poLine ? ` (${poLine.unit})` : ''}`}
              error={problem('quantity')}
              className="md:col-start-1"
            >
              <Input
                id={`${at}-quantity`}
                name="quantity"
                inputMode="decimal"
                autoComplete="off"
                value={line.quantity}
                onChange={(e) => onLine({ quantity: e.target.value })}
                className="tabular-nums"
                {...describedBy(`${at}-quantity`, problem('quantity'))}
              />
            </LabeledField>
            <LabeledField id={`${at}-rate`} label="Rate" error={problem('rate')}>
              <MoneyInput
                id={`${at}-rate`}
                name="rate"
                value={line.rate}
                onChange={(value) => onLine({ rate: value })}
                {...describedBy(`${at}-rate`, problem('rate'))}
              />
              {differs && (
                <span className="font-semibold text-status-amber-fg text-xs tabular-nums">
                  {differs}
                </span>
              )}
            </LabeledField>
          </>
        ) : (
          <>
            <LabeledField
              id={`${at}-description`}
              label="What it's for"
              error={problem('description')}
              className="max-md:col-span-2"
            >
              <Input
                id={`${at}-description`}
                name="description"
                autoComplete="off"
                maxLength={BILL_LINE_DESCRIPTION_MAX}
                value={line.description}
                placeholder={line.kind === 'old_books' ? OLD_BOOKS_MEMO : 'Roofing works, Block C'}
                onChange={(e) => onLine({ description: e.target.value })}
                {...describedBy(`${at}-description`, problem('description'))}
              />
            </LabeledField>
            <LabeledField
              id={`${at}-amount`}
              label="Amount before VAT"
              error={problem('amount')}
              className="max-md:col-span-2"
            >
              <MoneyInput
                id={`${at}-amount`}
                name="amount"
                value={line.amount}
                onChange={(value) => onLine({ amount: value })}
                {...describedBy(`${at}-amount`, problem('amount'))}
              />
              {line.kind === 'old_books' && props.oldBooks && (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {moneyText(props.oldBooks, 'NGN')} on accrued expenses
                </span>
              )}
            </LabeledField>
          </>
        )}
        <div className="flex flex-col gap-2 max-md:col-span-2 max-md:flex-row max-md:items-baseline max-md:justify-between">
          <span className="font-medium text-sm md:text-right">Amount</span>
          <output
            htmlFor={line.kind === 'po' ? `${at}-quantity ${at}-rate` : `${at}-amount`}
            className={cn(
              'font-semibold text-sm tabular-nums md:flex md:h-10 md:items-center md:justify-end',
              !amount && 'text-muted-foreground',
            )}
          >
            {amount ? moneyText(amount, 'NGN') : '—'}
          </output>
        </div>
      </div>
      <BillLineTax
        at={at}
        line={line}
        vatRate={props.vatRate}
        noVatWords={props.noVatWords}
        vatAmount={props.vatAmount}
        problem={problem}
        onLine={onLine}
      />
    </li>
  )
}
