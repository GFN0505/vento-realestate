import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Command, CommandList } from '@/components/ui/command'
import { subscriptionFixture } from '@/features/subscriptions/detail/subscription.fixture'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { RescheduleCommand } from './reschedule-command'

const ROUTE = '/_app/_shell/sales/subscriptions/{-$subscriptionId}'
const nav = vi.hoisted(() => ({
  navigate: vi.fn(),
  matches: [] as { routeId: string; params: { subscriptionId?: string } }[],
}))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ navigate: nav.navigate, history: { location: { state: {} } } }),
  useRouterState: ({ select }: { select: (s: { matches: typeof nav.matches }) => unknown }) =>
    select({ matches: nav.matches }),
}))
holdNetwork()

beforeEach(() => {
  nav.navigate.mockReset().mockResolvedValue(undefined)
  nav.matches = []
})

const sale = subscriptionFixture({ can: { reschedule: true } })

function palette(cached: typeof sale | null) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (cached) {
    queryClient.setQueryData(
      orpc.sales.subscriptions.get.queryOptions({ input: { id: cached.id } }).queryKey,
      cached,
    )
  }
  const go = (fn: () => Promise<void>) => () => void fn()
  render(
    <QueryClientProvider client={queryClient}>
      <Command shouldFilter={false}>
        <CommandList>
          <RescheduleCommand canEdit finance go={go} />
        </CommandList>
      </Command>
    </QueryClientProvider>,
  )
}

/** The search the command navigates with, worked out from an empty address. */
const searchOf = () => {
  const call = nav.navigate.mock.calls[0]?.[0] as {
    params: { subscriptionId?: string }
    search: (prev: Record<string, string | undefined>) => Record<string, string | undefined>
  }
  return { params: call.params, search: call.search({ entity: 'e1', q: 'ada' }) }
}

describe('⌘K Reschedule plan', () => {
  it('on a sale that can be rescheduled, opens its sheet there and names the sale', async () => {
    nav.matches = [{ routeId: ROUTE, params: { subscriptionId: sale.id } }]
    palette(sale)
    const item = screen.getByRole('option', { name: /Reschedule plan/ })
    expect(item).toHaveTextContent('SUB-0142')
    await userEvent.click(item)
    expect(searchOf()).toEqual({
      params: { subscriptionId: sale.id },
      search: { entity: 'e1', project: undefined, sheet: 'reschedule' },
    })
  })

  it('away from a sale, opens the picker over Subscriptions', async () => {
    palette(null)
    await userEvent.click(screen.getByRole('option', { name: 'Reschedule plan' }))
    expect(searchOf()).toEqual({
      params: { subscriptionId: undefined },
      search: { entity: 'e1', project: undefined, sheet: 'reschedule-pick' },
    })
  })

  it('on a sale that can’t be rescheduled, opens the picker instead', async () => {
    const ended = subscriptionFixture({ can: { reschedule: false } })
    nav.matches = [{ routeId: ROUTE, params: { subscriptionId: ended.id } }]
    palette(ended)
    const item = screen.getByRole('option', { name: 'Reschedule plan' })
    await userEvent.click(item)
    expect(searchOf().search.sheet).toBe('reschedule-pick')
  })
})
