import { screen } from '@testing-library/react'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { listFixture, rowFixture } from '../unmatched/unmatched.fixture'
import { unmatchedListInput, unmatchedListQuery } from '../unmatched/unmatched-queries'
import { UnmatchedLink, useUnmatchedCount } from './unmatched-link'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => (
    <a href={to} aria-label={(rest as { 'aria-label'?: string })['aria-label']}>
      {children}
    </a>
  ),
}))
holdNetwork()

const flags = { features: [{ key: 'finance.paystack' as const, earlyAccess: false }] }

function Door() {
  return <UnmatchedLink count={useUnmatchedCount(undefined)} />
}

function show(me = testMe('finance', flags), total = 2) {
  renderWithMe(<Door />, me, undefined, (qc) =>
    qc.setQueryData(
      unmatchedListQuery(unmatchedListInput({})).queryKey,
      listFixture([rowFixture(1)], { total }),
    ),
  )
}

describe("Receipts' Unmatched money in link", () => {
  it('shows the count and opens the queue', () => {
    show()
    const link = screen.getByRole('link', { name: 'Unmatched money in, 2 payments' })
    expect(link).toHaveTextContent('Unmatched money in · 2')
    expect(link).toHaveAttribute('href', '/finance/unmatched')
  })

  it('stays away while nothing waits, without Paystack, or for a member limited to projects', () => {
    show(testMe('finance', flags), 0)
    show(testMe('finance'))
    const limited = testMe('finance', flags)
    show(
      limited.member
        ? { ...limited, member: { ...limited.member, projectIds: ['p'], projects: [] } }
        : limited,
    )
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('reads "Unmatched · 3" on the phone bar', () => {
    renderWithMe(<UnmatchedLink count={3} short />, testMe('finance'))
    expect(screen.getByRole('link', { name: 'Unmatched money in, 3 payments' })).toHaveTextContent(
      'Unmatched · 3',
    )
  })
})
