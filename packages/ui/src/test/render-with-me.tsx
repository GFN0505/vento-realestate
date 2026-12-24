import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { Me } from '@vento/shared'
import type { ReactNode } from 'react'
import { type VentoClient, VentoClientProvider } from '../account/client-context'
import { meQuery } from '../account/me-query'
import { testVentoClient } from './vento-client'

type Options = {
  /** The app's client (web passes its own, so its tests' `vi.mock`s apply). */
  vento?: VentoClient
  /** Other cached queries the component reads. */
  seed?: (queryClient: QueryClient) => void
}

/** Renders with `me` already loaded, as each app's guard guarantees inside its shell. */
export function renderWithMe(ui: ReactNode, me: Me, { vento, seed }: Options = {}) {
  const client = vento ?? testVentoClient()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(meQuery(client.orpc).queryKey, me)
  seed?.(queryClient)
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <VentoClientProvider value={client}>{ui}</VentoClientProvider>
      </QueryClientProvider>,
    ),
  }
}
