import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Me, SystemRoleKey } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { checksOf, paidTwiceRow } from './paid-twice.fixture'
import { PaidTwiceFlag } from './paid-twice-flag'
import { PaidTwiceSheet } from './paid-twice-sheet'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))
const read = vi.hoisted(() => ({ list: vi.fn(), input: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  const queryOptions = ({ input }: { input: unknown }) => {
    read.input(input)
    return { queryKey: ['paid-twice', input], queryFn: () => read.list(input), retry: false }
  }
  return {
    ...real,
    orpc: {
      account: real.orpc.account,
      roles: real.orpc.roles,
      payments: { paidTwiceChecks: { queryOptions } },
    },
  }
})

holdNetwork()
beforeEach(() => {
  read.list.mockReset()
  read.input.mockReset()
})

const me = (role: SystemRoleKey, projectLimited = false): Me => {
  const base = testMe(role, { features: [{ key: 'finance', earlyAccess: false }] })
  if (!base.member) throw new Error('no member')
  return projectLimited
    ? { ...base, member: { ...base.member, projectIds: ['p'], projects: [] } }
    : base
}
const flag = (m: Me) => renderWithMe(<PaidTwiceFlag subscriptionId="s1" />, m)
const sheet = (m: Me, entity?: string) =>
  renderWithMe(<PaidTwiceSheet open entity={entity} onClose={() => {}} />, m)
const markChecked = () => screen.queryByRole('button', { name: 'Mark checked' })

describe('Paid twice? on a sale, by who is looking', () => {
  it('offers Mark checked to Finance', async () => {
    read.list.mockResolvedValue(checksOf([paidTwiceRow]))
    flag(me('finance'))
    expect(await screen.findByRole('button', { name: 'Mark checked' })).toBeVisible()
    expect(read.input).toHaveBeenCalledWith(
      expect.objectContaining({ subscriptionId: 's1', status: 'open' }),
    )
  })

  it('reads and shows nothing to Sales, who has no Finance access', () => {
    flag(me('sales'))
    expect(read.list).not.toHaveBeenCalled()
    expect(markChecked()).toBeNull()
  })

  it('shows a viewer the two payments, without Mark checked', async () => {
    read.list.mockResolvedValue(checksOf([paidTwiceRow]))
    flag(me('viewer'))
    expect(await screen.findByRole('article')).toBeVisible()
    expect(markChecked()).toBeNull()
  })

  it('reads and shows nothing to a member limited to projects', () => {
    flag(me('finance', true))
    expect(read.list).not.toHaveBeenCalled()
    expect(screen.queryByRole('article')).toBeNull()
  })
})

describe('Paid twice? sheet', () => {
  it('offers Try again when the checks fail to load', async () => {
    read.list
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(checksOf([paidTwiceRow]))
    sheet(me('finance'))
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('article')).toBeVisible()
  })

  it('says there is nothing to check when none are open', async () => {
    read.list.mockResolvedValue(checksOf([]))
    sheet(me('finance'))
    expect(await screen.findByText(/No sales to check/)).toBeVisible()
  })

  it('reads only the picked company, a page at a time', async () => {
    read.list.mockResolvedValue(checksOf([paidTwiceRow], 13))
    const company = paidTwiceRow.company.id
    sheet(me('finance'), company)
    await userEvent.click(await screen.findByRole('button', { name: /next/i }))
    expect(read.input).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }))
    expect(read.input).toHaveBeenCalledWith(expect.objectContaining({ entityId: company }))
  })
})
