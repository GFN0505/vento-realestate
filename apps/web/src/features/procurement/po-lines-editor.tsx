import { PHASE_LABELS, type ProjectDetail } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { formatDate } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { XIcon } from 'lucide-react'
import { MoneyInput } from '@/components/money-input'
import { naira } from '@/features/projects/costs/money-words'
import type { PoProblems } from './po-input'
import {
  aboveBoqBy,
  lineAmountOf,
  lineRate,
  type PoDefaults,
  type PoFormLine,
  type PoVendor,
} from './po-values'
import { PROCUREMENT_COPY } from './procurement-words'

type Props = {
  id: string
  project: ProjectDetail
  lines: readonly PoFormLine[]
  defaults: PoDefaults
  vendor: PoVendor | null
  problems: PoProblems
  onLine: (index: number, patch: Partial<PoFormLine>) => void
  onRemove: (index: number) => void
}

/** "BUA Distributors · 25 Nov 2026", "Library · 25 Nov 2026", "BoQ rate". */
function sourceChip(s: NonNullable<PoDefaults['rates'][number]>, vendor: PoVendor | null): string {
  const when = s.rateOn ? ` · ${formatDate(s.rateOn)}` : ''
  if (s.source === 'vendor') return `${vendor?.name ?? 'Vendor'}${when}`
  if (s.source === 'library') return `Material rates${when}`
  return 'BoQ rate'
}

/**
 * The PO's lines (board POCreate): description, phase (fixed for a BoQ item), quantity, unit
 * (fixed for a BoQ item), rate with where its pre-fill came from, and the amount. "₦1,200 above
 * BoQ" in amber; a line without a BoQ item says "Not in the BoQ". One block per line, two
 * columns on phones, so nothing scrolls sideways.
 */
export function PoLinesEditor({
  id,
  project,
  lines,
  defaults,
  vendor,
  problems,
  onLine,
  onRemove,
}: Props) {
  return (
    <ol className="flex flex-col gap-3">
      {lines.map((line, i) => {
        const at = `${id}-line-${i}`
        const p = (field: string) => problems[`lines.${i}.${field}`]
        const rate = lineRate(line, i, defaults)
        const amount = lineAmountOf(line.quantity, rate)
        const above = aboveBoqBy(rate, line.boqRate)
        const suggestion = line.rate === null ? defaults.rates[i] : undefined
        const fixed = line.boqItemId !== null
        const name = line.description || `Line ${i + 1}`
        return (
          <li
            key={line.key}
            aria-label={name}
            className="flex flex-col gap-3 rounded-[10px] border bg-card px-3.5 py-3 sm:px-4"
          >
            <div className="flex items-start gap-2">
              {fixed ? (
                <p className="flex min-w-0 flex-1 flex-col pt-1">
                  <span className="font-semibold text-sm">{line.description}</span>
                  <span className="text-muted-foreground text-xs">From the BoQ</span>
                </p>
              ) : (
                <Field data-invalid={!!p('description')} className="min-w-0 flex-1">
                  <FieldLabel htmlFor={`${at}-description`}>Item</FieldLabel>
                  <Input
                    id={`${at}-description`}
                    name="description"
                    autoComplete="off"
                    value={line.description}
                    placeholder="Sharp sand, 30-tonne trip"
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
                disabled={lines.length === 1}
                className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-hidden hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40 max-md:size-11"
              >
                <XIcon aria-hidden className="size-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,0.8fr)_minmax(0,0.6fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <Field data-invalid={!!p('phaseId')} className="max-md:col-span-2">
                <FieldLabel htmlFor={`${at}-phase`}>Phase</FieldLabel>
                <NativeSelect
                  id={`${at}-phase`}
                  name="phaseId"
                  value={line.phaseId}
                  disabled={fixed}
                  aria-invalid={!!p('phaseId')}
                  onChange={(e) => onLine(i, { phaseId: e.target.value })}
                >
                  {project.phases.map((ph) => (
                    <option key={ph.id} value={ph.id}>
                      {PHASE_LABELS[ph.phase]}
                    </option>
                  ))}
                </NativeSelect>
                <FieldError>{p('phaseId')}</FieldError>
              </Field>
              <Field data-invalid={!!p('quantity')}>
                <FieldLabel htmlFor={`${at}-quantity`}>Quantity</FieldLabel>
                <Input
                  id={`${at}-quantity`}
                  name="quantity"
                  inputMode="decimal"
                  autoComplete="off"
                  value={line.quantity}
                  aria-invalid={!!p('quantity')}
                  onChange={(e) => onLine(i, { quantity: e.target.value })}
                  className="tabular-nums"
                />
                <FieldError>{p('quantity')}</FieldError>
              </Field>
              <Field data-invalid={!!p('unit')}>
                <FieldLabel htmlFor={`${at}-unit`}>Unit</FieldLabel>
                <Input
                  id={`${at}-unit`}
                  name="unit"
                  autoComplete="off"
                  value={line.unit}
                  readOnly={fixed}
                  placeholder="bag"
                  aria-invalid={!!p('unit')}
                  onChange={(e) => onLine(i, { unit: e.target.value })}
                />
                <FieldError>{p('unit')}</FieldError>
              </Field>
              <Field data-invalid={!!p('rate')}>
                <FieldLabel htmlFor={`${at}-rate`}>Rate</FieldLabel>
                <MoneyInput
                  id={`${at}-rate`}
                  name="rate"
                  value={rate}
                  aria-invalid={!!p('rate')}
                  onChange={(value) => onLine(i, { rate: value })}
                />
                <FieldError>{p('rate')}</FieldError>
                {suggestion && (
                  <span className="text-muted-foreground text-xs">
                    {sourceChip(suggestion, vendor)}
                  </span>
                )}
                {above && (
                  <span className="font-semibold text-status-amber-fg text-xs tabular-nums">
                    {naira(above)} above BoQ
                  </span>
                )}
              </Field>
              <div className="flex flex-col gap-2 max-md:col-span-2 max-md:flex-row max-md:items-baseline max-md:justify-between">
                <span className="font-medium text-sm md:text-right">Amount</span>
                <output
                  htmlFor={`${at}-quantity ${at}-rate`}
                  className={cn(
                    'font-semibold text-sm tabular-nums md:flex md:h-10 md:items-center md:justify-end',
                    !amount && 'text-muted-foreground',
                  )}
                >
                  {amount ? naira(amount) : '—'}
                </output>
              </div>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
