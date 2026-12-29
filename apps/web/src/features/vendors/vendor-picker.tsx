import { useQuery } from '@tanstack/react-query'
import { Input } from '@vento/ui/ui/input'
import { ClipboardCheckIcon, XIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { vendorOptionsQuery } from './vendors-queries'

export type PickedVendor = { id: string; name: string }

type Props = {
  id: string
  /** What's typed: a supplier's name when no vendor is picked. */
  text: string
  onText: (text: string) => void
  vendor: PickedVendor | null
  onVendor: (vendor: PickedVendor | null) => void
  invalid?: boolean
  describedBy?: string
  placeholder?: string
  /** What no match says, when a typed name can't stay as typed (New bill: add them first). */
  noMatch?: ReactNode
}

const row =
  'flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm outline-hidden hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'

/**
 * A vendor from the vendors list (live ones, by name), or a name typed as it is (Add quote now,
 * purchase orders later). Typing never blocks: a supplier who isn't a vendor yet stays typed.
 */
export function VendorPicker({
  id,
  text,
  onText,
  vendor,
  onVendor,
  invalid,
  describedBy,
  placeholder,
  noMatch = "No vendor called that. It's saved as typed.",
}: Props) {
  const settled = useDebouncedValue(text.trim(), 250)
  const results = useQuery({
    ...vendorOptionsQuery(settled, 6),
    enabled: !vendor && settled.length >= 2,
  })
  const items = results.data?.items ?? []

  if (vendor) {
    return (
      <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2">
        <ClipboardCheckIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-medium text-sm">
          {vendor.name} <span className="font-normal text-muted-foreground">· Vendor</span>
        </span>
        <button
          // The field's label points here once a vendor is picked, with its problem if any.
          id={id}
          type="button"
          aria-label={`Unlink ${vendor.name}`}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onClick={() => onVendor(null)}
          className="flex size-8 items-center justify-center rounded-md text-muted-foreground outline-hidden hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:size-11"
        >
          <XIcon aria-hidden className="size-4" />
        </button>
      </div>
    )
  }
  const show = settled.length >= 2 && text.trim().length >= 2
  return (
    <div className="flex flex-col gap-1.5">
      <Input
        id={id}
        autoComplete="off"
        value={text}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(e) => onText(e.target.value)}
      />
      {show && items.length > 0 && (
        <ul
          aria-label="Vendors found"
          className="flex max-h-60 flex-col overflow-y-auto rounded-lg border"
        >
          {items.map((v) => (
            <li key={v.id} className="border-b last:border-b-0">
              <button
                type="button"
                className={row}
                onClick={() => {
                  onVendor({ id: v.id, name: v.name })
                  onText('')
                }}
              >
                <span className="min-w-0 flex-1 truncate font-medium">{v.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="text-muted-foreground text-xs empty:hidden">
        {!show || !results.isSuccess
          ? ''
          : items.length === 0
            ? noMatch
            : `${items.length} ${items.length === 1 ? 'vendor' : 'vendors'} found`}
      </p>
    </div>
  )
}
