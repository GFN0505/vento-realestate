import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { moneyText } from '@vento/shared'
import { useState } from 'react'
import type { PickOption } from '@/features/sales/reserve/pick-list'
import { orpc } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'

const FOUND = 6

/** Available units by number (in the shell's project when one is picked): "A-14 · 3-bed terrace". */
export function useUnitPicker(projectId: string | undefined) {
  const [text, setText] = useState('')
  const q = useDebouncedValue(text.trim(), 250)
  const query = useQuery(
    orpc.sales.units.list.queryOptions({
      input: {
        q: q || undefined,
        projectId,
        status: 'available',
        page: 1,
        pageSize: FOUND,
        sort: 'number',
        dir: 'asc',
      },
      staleTime: 15_000,
      placeholderData: keepPreviousData,
    }),
  )
  const options: PickOption[] = (query.data?.items ?? []).map((u) => ({
    id: u.id,
    title: `${u.number} · ${u.type.name}`,
    detail: u.project.name,
    aside: u.listPrice ? moneyText(u.listPrice, 'NGN') : 'No price',
  }))
  return { text, setText, options, searching: query.isFetching || q !== text.trim() }
}
