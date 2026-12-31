import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { moneyText } from '@vento/shared'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { Input } from '@vento/ui/ui/input'
import { ChevronRightIcon, LoaderCircleIcon, SearchIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { orpc } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'

const MIN = 2

/** One sale as the picker lists it: the buyer, "SUB-0142 · Victoria Gardens A-14", a figure. */
export type PickerItem = {
  id: string
  title: string
  line: string
  aside: { label: string; value: string }
}

/** What a picker searches: its matches for `q` (only asked once `enabled`). */
export type PickerSource = (
  q: string,
  enabled: boolean,
) => { items: PickerItem[]; fetching: boolean; error: unknown }

/** Record receipt's: the sales money can land on, with their balance (Finance create). */
const useReceiptSubscriptions: PickerSource = (q, enabled) => {
  const found = useQuery({
    ...orpc.finance.receipts.subscriptions.queryOptions({
      input: { q, pageSize: 8 },
      staleTime: 30_000,
      placeholderData: keepPreviousData,
    }),
    enabled,
  })
  return {
    items: (found.data?.items ?? []).map((s) => ({
      id: s.id,
      title: s.buyerName,
      line: `${s.number} · ${s.projectName} ${s.unitNumber}`,
      aside: { label: 'Balance', value: moneyText(s.balance, s.currency) },
    })),
    fetching: found.isFetching,
    error: found.isError ? found.error : null,
  }
}

/**
 * Record receipt from ⌘K: find the subscription by buyer, phone, unit or SUB number (spec
 * *Receipt*), up to 8 with their balance. Picking one fills the sheet. Slice 8's Reschedule plan
 * picker passes its own source (active sales) and no-match words.
 */
export function SubscriptionPicker({
  onPick,
  useFound = useReceiptSubscriptions,
  noMatch = (q) => `No open subscription matches “${q}”.`,
  min = MIN,
  label = 'Subscription',
  initial = '',
  hint,
  autoFocus = true,
  onText,
}: {
  onPick: (id: string, item: PickerItem) => void
  useFound?: PickerSource
  /** "" when nothing is typed yet (a picker that lists up front). */
  noMatch?: (q: string) => string
  /** Characters before it asks; 0 lists its source's first matches at once. */
  min?: number
  label?: string
  /** Typed in already (Finance slice 13: the payer's or buyer's name), so matches show at once. */
  initial?: string
  /** A line under the label (what Paystack said about the payer). */
  hint?: string
  /** On desktop only, as ever; off where the picker opens beside a list. */
  autoFocus?: boolean
  /** Told what's typed, so a picker opened again (Change) can start from it. */
  onText?: (text: string) => void
}) {
  const id = useId()
  const [text, setText] = useState(initial)
  const q = useDebouncedValue(text.trim(), 250)
  const enabled = q.length >= min
  const found = useFound(q, enabled)
  const items = enabled ? found.items : []
  const searching = enabled && (q !== text.trim() || found.fetching)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <label htmlFor={`${id}-q`} className="font-semibold text-sm">
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
            {hint}
          </p>
        )}
      </div>
      <div className="relative">
        <SearchIcon
          aria-hidden
          className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 size-4 text-muted-foreground"
        />
        <Input
          id={`${id}-q`}
          type="search"
          name="subscription"
          autoComplete="off"
          spellCheck={false}
          // The cursor starts here on desktop only; phones keep the keyboard down.
          autoFocus={autoFocus && hasFinePointer()}
          value={text}
          placeholder="Buyer, phone, unit or SUB number"
          aria-describedby={hint ? `${id}-hint ${id}-status` : `${id}-status`}
          onChange={(e) => {
            setText(e.target.value)
            onText?.(e.target.value)
          }}
          className="pl-9"
        />
        {searching && (
          <LoaderCircleIcon
            aria-hidden
            className="-translate-y-1/2 absolute top-1/2 right-3 size-4 animate-spin text-muted-foreground motion-reduce:animate-none"
          />
        )}
      </div>
      <p id={`${id}-status`} aria-live="polite" className="text-muted-foreground text-xs">
        {found.error && enabled
          ? apiErrorMessage(found.error)
          : !enabled
            ? 'Type at least 2 letters or digits.'
            : !searching && items.length === 0
              ? noMatch(q)
              : ''}
      </p>
      {items.length > 0 && (
        <ul
          aria-label="Subscriptions found"
          className="flex flex-col divide-y rounded-[10px] border"
        >
          {items.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => onPick(s.id, s)}
                className="flex min-h-14 w-full items-center gap-3 px-3.5 py-2.5 text-left outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate font-semibold text-sm">{s.title}</span>
                  {/* Wraps, never cut: the unit is at its end. */}
                  <span className="text-muted-foreground text-xs tabular-nums [overflow-wrap:anywhere]">
                    {s.line}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end text-xs tabular-nums">
                  <span className="text-muted-foreground">{s.aside.label}</span>
                  <span className="font-medium">{s.aside.value}</span>
                </span>
                <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
