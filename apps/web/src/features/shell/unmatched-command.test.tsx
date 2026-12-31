import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Me } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { Command, CommandList } from '@vento/ui/ui/command'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { FinanceCommands } from './finance-commands'

const router = vi.hoisted(() => ({ navigate: vi.fn() }))
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => router,
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ matches: [], location: { search: {} } }),
}))
vi.mock('@/lib/overlay-history', () => ({
  useOverlayHistory: () => ({ opened: () => {}, close: () => {} }),
}))

holdNetwork()
beforeEach(() => router.navigate.mockReset())

const finance = { key: 'finance' as const, earlyAccess: false }
const paystack = { features: [finance, { key: 'finance.paystack' as const, earlyAccess: false }] }
const show = (me: Me, close = vi.fn()) => {
  renderWithMe(
    <Command>
      <CommandList>
        <FinanceCommands search="" close={close} />
      </CommandList>
    </Command>,
    me,
  )
  return close
}
const command = () => screen.queryByRole('option', { name: 'Go to Unmatched money in' })

describe('Unmatched money in from ⌘K', () => {
  it('opens the queue, keeping only the picked company', async () => {
    const close = show(testMe('viewer', paystack))
    const option = command()
    if (!option) throw new Error('no command')
    await userEvent.click(option)
    expect(close).toHaveBeenCalled()
    const nav = router.navigate.mock.calls.at(-1)?.[0] as {
      to: string
      search: (prev: Record<string, unknown>) => unknown
    }
    expect(nav.to).toBe('/finance/unmatched')
    expect(nav.search({ entity: 'vg', q: 'x' })).toEqual({ entity: 'vg' })
  })

  it('is absent without Paystack', () => {
    show(testMe('finance', { features: [finance] }))
    expect(screen.getByRole('option', { name: 'Go to Receipts' })).toBeVisible()
    expect(command()).toBeNull()
  })

  it('is absent for a member limited to projects', () => {
    const me = testMe('finance', paystack)
    if (!me.member) throw new Error('no member')
    show({ ...me, member: { ...me.member, projectIds: ['p'], projects: [] } })
    expect(screen.getByRole('option', { name: 'Go to Receipts' })).toBeVisible()
    expect(command()).toBeNull()
  })
})

describe('Paystack settlements from ⌘K', () => {
  it('opens Integrations with the settlements panel in the picked company', async () => {
    const close = show(testMe('viewer', paystack))
    await userEvent.click(screen.getByRole('option', { name: 'Go to Paystack settlements' }))
    expect(close).toHaveBeenCalled()
    const nav = router.navigate.mock.calls.at(-1)?.[0] as {
      to: string
      search: (prev: Record<string, unknown>) => unknown
    }
    expect(nav.to).toBe('/settings/integrations')
    expect(nav.search({ entity: 'vg', sheet: 'connect' })).toEqual({
      entity: 'vg',
      panel: 'settlements',
    })
  })

  it('is absent without Paystack', () => {
    show(testMe('finance', { features: [finance] }))
    expect(screen.queryByRole('option', { name: 'Go to Paystack settlements' })).toBeNull()
  })
})
