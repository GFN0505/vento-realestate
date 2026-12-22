import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { countryName, segmentLabel } from '@vento/shared'
import { useState } from 'react'
import { phoneText } from '@/features/contacts/contact-words'
import { orpc } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import type { PickOption } from './pick-list'

const FOUND = 6

/**
 * Live buyers by name, phone or email: "Adaeze Okonkwo · 0803 123 4567 · Lagos". `initial` is the
 * name of a buyer picked already, so the list opens on them.
 */
export function useBuyerPicker(initial = '') {
  const [text, setText] = useState(initial)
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
