import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { BoqItemRow } from '@vento/shared'
import { PlusIcon } from 'lucide-react'
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { quantityText } from '@/features/projects/costs/boq-words'
import { naira } from '@/features/projects/costs/money-words'
import { orpc } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { cn } from '@/lib/utils'

const PAGE = 8

/** "18,400 bag at ₦8,600" */
const itemFacts = (item: BoqItemRow) =>
  `${quantityText(item.quantity)} ${item.unit} at ${naira(item.rate)}`

/**
 * Pick an item from the project's BoQ (board MaterialRequest's items picker): search by
 * description, each row with its quantity and BoQ rate. Items already picked are left out.
 */
export function BoqSearch({
  id,
  projectId,
  picked,
  onPick,
  label = 'Search the BoQ',
}: {
  id: string
  projectId: string
  picked: readonly string[]
  onPick: (item: BoqItemRow) => void
  label?: string
}) {
  const [text, setText] = useState('')
  const q = useDebouncedValue(text.trim(), 250)
  const results = useQuery({
    ...orpc.projects.boq.list.queryOptions({
      input: { projectId, search: q || undefined, page: 1, pageSize: PAGE },
      staleTime: 30_000,
      placeholderData: keepPreviousData,
    }),
  })
  const items = (results.data?.items ?? []).filter((i) => !picked.includes(i.id))
  // Older results while the new search is on its way: dimmed, so nobody picks from them blind.
  const stale = q !== text.trim() || (results.isFetching && results.isPlaceholderData)
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Input
        id={id}
        type="search"
        autoComplete="off"
        enterKeyHint="search"
        value={text}
        placeholder={label}
        onChange={(e) => setText(e.target.value)}
      />
      {items.length > 0 && (
        <ul
          aria-label="BoQ items"
          aria-busy={stale || undefined}
          className={cn(
            'flex max-h-72 flex-col divide-y overflow-y-auto rounded-[10px] border transition-opacity',
            stale && 'opacity-60',
          )}
        >
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => {
                  onPick(item)
                  setText('')
                }}
                className="flex min-h-11 w-full items-center gap-3 px-3.5 py-2 text-left outline-hidden transition-colors hover:bg-muted/60 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium text-sm">{item.description}</span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {itemFacts(item)}
                  </span>
                </span>
                <PlusIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="sr-only">Add</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="text-muted-foreground text-xs empty:hidden">
        {results.isSuccess && items.length === 0
          ? q
            ? 'No BoQ items match. Add it as an item not in the BoQ.'
            : 'No more BoQ items to add.'
          : ''}
      </p>
    </div>
  )
}
