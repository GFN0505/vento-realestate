import { screen, waitFor } from '@testing-library/react'
import type { Me, StatementLineRow } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { listOf, noticeRow } from '@/features/finance/transfers/transfers.fixture'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { LineNotice } from './line-notice'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))
const read = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('@/features/finance/transfers/transfers-queries', () => ({
  saleNoticesQuery: (id: string) => ({
    queryKey: ['sale-notices', id],
    queryFn: () => read.list(id),
    retry: false,
  }),
}))

holdNetwork()
beforeEach(() => {
  read.list.mockReset()
  read.list.mockResolvedValue(listOf([noticeRow(1)]))
})

const me = testMe('finance', {
  features: [
    { key: 'finance', earlyAccess: false },
    { key: 'finance.payment_page', earlyAccess: false },
  ],
})
const show = (line: Partial<StatementLineRow>, who: Me = me) =>
  renderWithMe(
    <LineNotice
      line={{ amount: '2479167.00', currency: 'NGN', ...line } as StatementLineRow}
      saleId="s1"
    />,
    who,
  )
const suggestion = () => screen.queryByRole('region', { name: 'A buyer told us about this' })

describe('A waiting notice beside a statement line', () => {
  it('is suggested for the same amount, with Open transfer', async () => {
    show({})
    expect(await screen.findByRole('link', { name: 'Open transfer' })).toBeVisible()
    expect(suggestion()).toHaveTextContent('Adaeze says they sent ₦2,479,167.00 on 30 Dec 2026')
  })

  it.each([
    ['one kobo less', { amount: '2479166.99' }],
    ['another currency', { currency: 'USD' as const }],
  ])('is not suggested for %s', async (_name, line) => {
    show(line)
    await waitFor(() => expect(read.list).toHaveBeenCalled())
    expect(suggestion()).toBeNull()
  })

  it('is not read for a member limited to projects', () => {
    if (!me.member) throw new Error('no member')
    show({}, { ...me, member: { ...me.member, projectIds: ['p'], projects: [] } })
    expect(read.list).not.toHaveBeenCalled()
  })
})
