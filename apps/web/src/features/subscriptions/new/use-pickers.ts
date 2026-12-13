import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { countryName, moneyText, segmentLabel } from '@vento/shared'
import { useState } from 'react'
import { phoneText } from '@/features/contacts/contact-words'
import { orpc } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import type { PickOption } from './pick-list'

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

/** Live buyers by name, phone or email: "Adaeze Okonkwo · 0803 123 4567 · Lagos". */
export function useBuyerPicker() {
  const [text, setText] = useState('')
  const q = useDebouncedValue(text.trim(), 250)
  const query = useQuery({
    ...orpc.sales.buyers.list.queryOptions({
      input: { q, page: 1, pageSize: FOUND, archived: false, sort: 'name', dir: 'asc' },
      staleTime: 15_000,
      placeholderData: keepPreviousData,
    }),
    enabled: q.length >= 2,
  })
  const options: PickOption[] =
    q.length < 2
      ? []
      : (query.data?.items ?? []).map((b) => ({
          id: b.id,
          title: b.name,
          detail:
            [phoneText(b.phone), b.country ? countryName(b.country) : null, segmentLabel(b.segment)]
              .filter(Boolean)
              .join(' · ') || 'No phone or country yet',
        }))
  return {
    text,
    setText,
    q,
    options,
    searching: q.length >= 2 && (query.isFetching || q !== text.trim()),
  }
}
