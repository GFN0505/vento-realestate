import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { endMenuFor } from './end-menu'
import { EndingBanner } from './ending-banner'
import { subscriptionFixture } from './subscription.fixture'
import { SubscriptionHeader } from './subscription-header'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))

holdNetwork()

const header = (s = subscriptionFixture(), open = vi.fn()) =>
  renderWithMe(
    <SubscriptionHeader
      s={s}
      onExtend={null}
      onShare={null}
      sharing={false}
      onAllocate={null}
      end={endMenuFor(s, open)}
    />,
    testMe('sales'),
  )

const ending = {
  kind: 'defaulted' as const,
  reason: 'missed_payments' as const,
  note: 'Unreachable since October',
  endedOn: '2026-12-15',
  endedAt: '2026-12-15T10:00:00.000Z',
  byName: 'Grace Umeh',
  approvers: ['Aisha Bello', 'Olumide Bankole'],
}

describe('ending from the subscription header', () => {
  it('offers Cancel subscription and Mark as defaulted under ⋯ on an overdue sale', async () => {
    const user = userEvent.setup()
    const open = vi.fn()
    header(subscriptionFixture({ overdue: true, can: { cancel: true, markDefaulted: true } }), open)
    await user.click(screen.getByRole('button', { name: 'More actions for SUB-0142' }))
    await user.click(screen.getByRole('menuitem', { name: 'Mark as defaulted' }))
    expect(open).toHaveBeenCalledWith('default')
  })

  it('turns Mark as defaulted off with its reason while nothing is overdue', async () => {
    const user = userEvent.setup()
    header(subscriptionFixture({ can: { cancel: true, markDefaulted: false } }))
    await user.click(screen.getByRole('button', { name: 'More actions for SUB-0142' }))
    expect(screen.getByRole('menuitem', { name: /Mark as defaulted/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(screen.getByText('Only overdue subscriptions can be marked as defaulted.')).toBeVisible()
    expect(screen.getByRole('menuitem', { name: 'Cancel subscription' })).toBeEnabled()
  })

  it('has no ⋯ for someone who can’t end the sale', () => {
    header(subscriptionFixture())
    expect(screen.queryByRole('button', { name: /More actions/ })).toBeNull()
  })

  it('dates the status on an ended sale and says who ended and approved it', () => {
    const s = subscriptionFixture({ status: 'defaulted', ending })
    header(s)
    expect(screen.getByText('Defaulted 15 Dec 2026')).toBeVisible()
    renderWithMe(<EndingBanner s={s} />, testMe('sales'))
    const banner = screen.getByRole('region', { name: 'Sale ended' })
    expect(banner).toHaveTextContent('Defaulted 15 Dec 2026 · Missed payments')
    expect(banner).toHaveTextContent(
      'Ended by Grace Umeh, approved by Aisha Bello, Olumide Bankole',
    )
    expect(banner).toHaveTextContent('Unreachable since October')
  })

  it('says an ending waits for approval, with Cancel request for whoever asked', () => {
    renderWithMe(<EndingBanner s={waiting(true)} />, testMe('sales'))
    const approval = screen.getByRole('region', { name: 'Approval' })
    expect(approval).toHaveTextContent('Default waiting for approval by Finance')
    expect(within(approval).getByRole('button', { name: 'Cancel request' })).toBeVisible()
  })

  it('hides Cancel request from someone who didn’t ask, without reading the request', () => {
    renderWithMe(<EndingBanner s={waiting(false)} />, testMe('sales'))
    const approval = screen.getByRole('region', { name: 'Approval' })
    expect(approval).toHaveTextContent('Default waiting for approval by Finance')
    expect(within(approval).queryByRole('button', { name: 'Cancel request' })).toBeNull()
  })
})

function waiting(isOwn: boolean) {
  return {
    ending: null,
    pendingEnd: {
      requestId: '01900000-0000-7000-8000-0000000000f1',
      kind: 'defaulted' as const,
      waitingFor: 'Finance',
      isOwn,
      requestedAt: '2026-12-18T09:00:00.000Z',
    },
  }
}
