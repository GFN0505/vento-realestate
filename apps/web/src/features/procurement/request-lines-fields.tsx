import { XIcon } from 'lucide-react'
import { useId } from 'react'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { quantityText } from '@/features/projects/costs/boq-words'
import { cleanQuantity } from '@/features/projects/costs/item-values'
import { naira } from '@/features/projects/costs/money-words'
import { PROCUREMENT_COPY } from './procurement-words'
import { moreThan } from './quantity-math'
import type { RequestLine, RequestProblems } from './request-values'

type Props = {
  lines: readonly RequestLine[]
  problems: RequestProblems
  onLine: (index: number, patch: Partial<RequestLine>) => void
  onRemove: (index: number) => void
}

const QUANTITY = /^\d{1,11}(\.\d{1,3})?$/

/**
 * The request's items: a BoQ item shows its words and "18,400 bag in the BoQ at ₦8,600" with a
 * quantity; a typed item asks for its words and unit too ("Not in the BoQ"). Asking for more
 * than the BoQ holds is allowed, in amber.
 */
export function RequestLinesFields({ lines, problems, onLine, onRemove }: Props) {
  const id = useId()
  if (lines.length === 0) return null
  return (
    <ol className="flex flex-col gap-2">
      {lines.map((line, i) => {
        const at = `${id}-${i}`
        const p = (field: string) => problems[`lines.${i}.${field}`]
        const name = line.description || `Item ${i + 1}`
        const q = cleanQuantity(line.quantity)
        const over = line.item && QUANTITY.test(q) && moreThan(q, line.item.quantity)
        return (
          <li
            key={line.key}
            aria-label={name}
            className="flex flex-col gap-2.5 rounded-[10px] border px-3.5 py-3"
          >
            <div className="flex items-start gap-2">
              {line.item ? (
                <p className="flex min-w-0 flex-1 flex-col pt-0.5">
                  <span className="font-semibold text-sm">{line.item.description}</span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {quantityText(line.item.quantity)} {line.item.unit} in the BoQ at{' '}
                    {naira(line.item.rate)}
                  </span>
                </p>
              ) : (
                <Field data-invalid={!!p('description')} className="min-w-0 flex-1">
                  <FieldLabel htmlFor={`${at}-description`}>Item</FieldLabel>
                  <Input
                    id={`${at}-description`}
                    name="description"
                    autoComplete="off"
                    value={line.description}
                    placeholder="Binding wire"
                    aria-invalid={!!p('description')}
                    onChange={(e) => onLine(i, { description: e.target.value })}
                  />
                  <FieldError>{p('description')}</FieldError>
                  <span className="text-muted-foreground text-xs">{PROCUREMENT_COPY.notInBoq}</span>
                </Field>
              )}
              <button
                type="button"
                aria-label={`Remove ${name}`}
                onClick={() => onRemove(i)}
                className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-hidden hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:size-11"
              >
                <XIcon aria-hidden className="size-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field data-invalid={!!p('quantity')}>
                <FieldLabel htmlFor={`${at}-quantity`}>Quantity</FieldLabel>
                <Input
                  id={`${at}-quantity`}
                  name="quantity"
                  inputMode="decimal"
                  autoComplete="off"
                  value={line.quantity}
                  aria-invalid={!!p('quantity')}
                  aria-describedby={over ? `${at}-over` : undefined}
                  onChange={(e) => onLine(i, { quantity: e.target.value })}
                  className="tabular-nums"
                />
                <FieldError>{p('quantity')}</FieldError>
              </Field>
              {line.item ? (
                <div className="flex flex-col gap-2">
                  <span className="font-medium text-sm">Unit</span>
                  <span className="flex h-10 items-center text-sm">{line.unit}</span>
                </div>
              ) : (
                <Field data-invalid={!!p('unit')}>
                  <FieldLabel htmlFor={`${at}-unit`}>Unit</FieldLabel>
                  <Input
                    id={`${at}-unit`}
                    name="unit"
                    autoComplete="off"
                    value={line.unit}
                    placeholder="roll"
                    aria-invalid={!!p('unit')}
                    onChange={(e) => onLine(i, { unit: e.target.value })}
                  />
                  <FieldError>{p('unit')}</FieldError>
                </Field>
              )}
            </div>
            {over && (
              <p id={`${at}-over`} className="font-semibold text-status-amber-fg text-xs">
                More than the BoQ quantity. It can still be requested.
              </p>
            )}
          </li>
        )
      })}
    </ol>
  )
}
