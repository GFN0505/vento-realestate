import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { hasHistory, registrationBodyName, scoreWords, type VendorOption } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Input } from '@vento/ui/ui/input'
import { CheckIcon, ClipboardCheckIcon } from 'lucide-react'
import { useState } from 'react'
import { naira } from '@/features/projects/costs/money-words'
import { registrationWords } from '@/features/vendors/vendor-words'
import { orpc } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import type { PoVendor } from './po-values'

type Props = {
  id: string
  vendor: PoVendor | null
  onVendor: (vendor: PoVendor | null) => void
  /** From `po.suggest`: live vendors who priced these lines' materials, best price first. */
  suggested: readonly VendorOption[]
  /** The materials on the lines, so a searched vendor shows its latest price too. */
  materialIds: readonly string[]
  problem?: string
}

/** "Ikeja Piling's COREN registration expired on 1 Oct 2026. Upload the renewed certificate to raise a PO." */
export function expiredWords(v: Pick<VendorOption, 'name' | 'registration'>): string | null {
  const r = v.registration
  if (r?.state !== 'expired') return null
  return `${v.name}'s ${registrationBodyName(r.body, r.bodyOther)} registration expired on ${formatDate(r.expiresOn)}. Upload the renewed certificate to raise a PO.`
}

/** "₦9,800 · 25 Nov 2026 · On time 92% · 4 POs". */
function optionFacts(v: VendorOption): string {
  const latest = v.latest[0]
  return [latest && `${naira(latest.rate)} · ${formatDate(latest.rateOn)}`, scoreWords(v.scorecard)]
    .filter(Boolean)
    .join(' · ')
}

const toVendor = (v: VendorOption): PoVendor => ({
  id: v.id,
  name: v.name,
  vatRegistered: v.vatRegistered,
  hasTin: v.hasTin,
  registration: v.registration,
})

/**
 * The PO's vendor (board POCreate, the quotes card): the vendors who priced these materials,
 * best recent price first, each with its last price, scorecard and registration; a search for
 * anyone else. An expired registration can't be picked, and says why.
 */
export function PoVendorField({ id, vendor, onVendor, suggested, materialIds, problem }: Props) {
  const [text, setText] = useState('')
  const settled = useDebouncedValue(text.trim(), 250)
  const found = useQuery({
    ...orpc.projects.vendors.options.queryOptions({
      input: {
        search: settled,
        materialIds: materialIds.slice(0, 20),
        page: 1,
        pageSize: 6,
      },
      staleTime: 30_000,
      placeholderData: keepPreviousData,
    }),
    enabled: vendor === null && settled.length >= 2,
  })
  if (vendor) {
    const reg = vendor.registration && registrationWords(vendor.registration)
    return (
      <div className="flex items-center gap-3 rounded-[10px] border bg-muted/40 px-3.5 py-3">
        <ClipboardCheckIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-semibold text-sm">{vendor.name}</span>
          <span className="text-muted-foreground text-xs">
            {[
              vendor.vatRegistered ? 'VAT registered' : 'Not VAT registered',
              reg && `${reg.body} · ${reg.when}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <Button
          id={id}
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onVendor(null)}
          aria-label={`Change vendor from ${vendor.name}`}
          className="max-md:h-11"
        >
          Change
        </Button>
      </div>
    )
  }
  const searching = settled.length >= 2 && text.trim().length >= 2
  // One row per vendor (a vendor who priced two of the lines comes back once per line).
  const list = [
    ...new Map((searching ? (found.data?.items ?? []) : suggested).map((v) => [v.id, v])).values(),
  ]
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="sr-only">
        Search vendors
      </label>
      <Input
        id={id}
        type="search"
        autoComplete="off"
        value={text}
        placeholder="Search vendors"
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-problem` : undefined}
        onChange={(e) => setText(e.target.value)}
      />
      {list.length > 0 && (
        <ul
          aria-label={searching ? 'Vendors found' : 'Vendors who priced these items'}
          className="flex flex-col divide-y rounded-[10px] border"
        >
          {list.map((v, i) => {
            const expired = expiredWords(v)
            return (
              <li key={v.id}>
                <button
                  type="button"
                  disabled={expired !== null}
                  onClick={() => onVendor(toVendor(v))}
                  className={cn(
                    'flex min-h-11 w-full items-start gap-3 px-3.5 py-2.5 text-left outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
                    expired ? 'cursor-not-allowed' : 'hover:bg-muted/60',
                  )}
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex flex-wrap items-center gap-x-2 font-semibold text-sm">
                      <span className={cn(expired && 'text-muted-foreground')}>{v.name}</span>
                      {!searching && i === 0 && !expired && hasHistory(v.scorecard) && (
                        <span className="inline-flex items-center gap-1 font-semibold text-status-emerald-fg text-xs">
                          <CheckIcon aria-hidden className="size-3" />
                          Best recent price
                        </span>
                      )}
                    </span>
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {optionFacts(v)}
                    </span>
                    {expired && <span className="text-status-rose-fg text-xs">{expired}</span>}
                    {!expired && !v.hasTin && (
                      <span className="text-status-amber-fg text-xs">No TIN</span>
                    )}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <p role="status" className="text-muted-foreground text-xs empty:hidden">
        {searching && found.isSuccess && list.length === 0
          ? 'No vendor called that. Add them on the Vendors page first.'
          : !searching && suggested.length === 0
            ? 'Nobody has priced these items yet. Search for the vendor.'
            : ''}
      </p>
      {problem && (
        <p id={`${id}-problem`} role="alert" className="text-destructive text-xs">
          {problem}
        </p>
      )}
    </div>
  )
}
