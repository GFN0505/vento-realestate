import { QueryClient } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import type { Me } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { Command, CommandList } from '@vento/ui/ui/command'
import { describe, expect, it, vi } from 'vitest'
import { meQuery } from '@/features/account/api'
import { FinanceCommands } from '@/features/shell/finance-commands'
import { Route } from '@/routes/_app/_shell/finance/transfers-to-check'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ navigate: vi.fn() }),
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ matches: [], location: { search: {} } }),
}))
vi.mock('@/lib/overlay-history', () => ({
  useOverlayHistory: () => ({ opened: () => {}, close: () => {} }),
}))
vi.mock('./transfers-door', () => ({ TransfersRoute: () => null }))

holdNetwork()

const finance = { key: 'finance' as const, earlyAccess: false }
const page = { key: 'finance.payment_page' as const, earlyAccess: false }
const on = testMe('finance', { features: [finance, page] })
const off = testMe('finance', { features: [finance] })
const limited: Me = on.member
  ? { ...on, member: { ...on.member, projectIds: ['p'], projects: [] } }
  : on

const command = (me: Me) => {
  renderWithMe(
    <Command>
      <CommandList>
        <FinanceCommands search="" close={() => {}} />
      </CommandList>
    </Command>,
    me,
  )
  return screen.queryByRole('option', { name: 'Go to Transfers to check' })
}

/** The route's guard, with `me` loaded as the shell has it. */
const visit = (me: Me) => {
  const queryClient = new QueryClient()
  queryClient.setQueryData(meQuery().queryKey, me)
  const guard = Route.options.beforeLoad as (o: { context: unknown }) => void
  return () => guard({ context: { queryClient } })
}

describe('Who can reach Transfers to check', () => {
  it('is in ⌘K for Finance', () => {
    expect(command(on)).toBeVisible()
  })

  it('is not in ⌘K for a member limited to projects', () => {
    expect(command(limited)).toBeNull()
  })

  it('is not in ⌘K without the payment page', () => {
    expect(command(off)).toBeNull()
  })

  it('opens for Finance', () => {
    expect(visit(on)).not.toThrow()
  })

  it('is not found for a member limited to projects, or without the payment page', () => {
    expect(visit(limited)).toThrow()
    expect(visit(off)).toThrow()
  })
})
