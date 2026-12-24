import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { endMenuFor } from './end-menu'
import { RescheduleBanner } from './reschedule-banner'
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

describe('Reschedule plan under ⋯', () => {
  it('comes first, above Mark as defaulted, and opens the sheet', async () => {
    const user = userEvent.setup()
    const open = vi.fn()
    header(
      subscriptionFixture({ can: { reschedule: true, cancel: true, markDefaulted: true } }),
      open,
    )
    await user.click(screen.getByRole('button', { name: 'More actions for SUB-0142' }))
    const items = screen.getAllByRole('menuitem').map((i) => i.textContent)
    expect(items).toEqual(['Reschedule plan', 'Mark as defaulted', 'Cancel subscription'])
    await user.click(screen.getByRole('menuitem', { name: 'Reschedule plan' }))
    expect(open).toHaveBeenCalledWith('reschedule')
  })

  it('shows ⋯ for someone who can only reschedule', async () => {
    const user = userEvent.setup()
    header(subscriptionFixture({ can: { reschedule: true } }))
    await user.click(screen.getByRole('button', { name: 'More actions for SUB-0142' }))
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Reschedule plan'])
  })

  it('isn’t offered without can.reschedule', async () => {
    const user = userEvent.setup()
    header(subscriptionFixture({ can: { cancel: true, markDefaulted: true } }))
    await user.click(screen.getByRole('button', { name: 'More actions for SUB-0142' }))
    expect(screen.queryByRole('menuitem', { name: 'Reschedule plan' })).toBeNull()
  })
})

const pending = (isOwn: boolean) => ({
  pendingReschedule: {
    requestId: '01900000-0000-7000-8000-0000000000f2',
    waitingFor: 'Finance',
    isOwn,
    requestedAt: '2026-12-20T09:00:00.000Z',
    askedBy: 'Grace Umeh',
  },
})

describe('the waiting banner', () => {
  it('says who asked and that the current schedule stays, with Cancel request for the maker', () => {
    renderWithMe(<RescheduleBanner s={pending(true)} />, testMe('sales'))
    const approval = screen.getByRole('region', { name: 'Approval' })
    expect(approval).toHaveTextContent('New schedule waiting for approval by Finance')
    expect(approval).toHaveTextContent(
      "Asked by Grace Umeh on 20 Dec 2026. The current schedule stays until it's approved.",
    )
    expect(within(approval).getByRole('link', { name: 'See the request' })).toBeVisible()
    expect(within(approval).getByRole('button', { name: 'Cancel request' })).toBeVisible()
  })

  it('offers others only See the request when they could approve it', () => {
    renderWithMe(<RescheduleBanner s={pending(false)} />, testMe('finance'))
    const approval = screen.getByRole('region', { name: 'Approval' })
    expect(within(approval).getByRole('link', { name: 'See the request' })).toBeVisible()
    expect(within(approval).queryByRole('button', { name: 'Cancel request' })).toBeNull()
  })

  it('shows nothing while no new schedule waits', () => {
    renderWithMe(<RescheduleBanner s={{ pendingReschedule: null }} />, testMe('sales'))
    expect(screen.queryByRole('region', { name: 'Approval' })).toBeNull()
  })
})

describe('See the request on the waiting banner', () => {
  it('is offered to the one who asked even without approval rights', () => {
    renderWithMe(<RescheduleBanner s={pending(true)} />, testMe('viewer'))
    const approval = screen.getByRole('region', { name: 'Approval' })
    expect(within(approval).getByRole('link', { name: 'See the request' })).toBeVisible()
    expect(within(approval).getByRole('button', { name: 'Cancel request' })).toBeVisible()
  })

  it('is left out for someone who neither asked nor could approve', () => {
    renderWithMe(<RescheduleBanner s={pending(false)} />, testMe('viewer'))
    const approval = screen.getByRole('region', { name: 'Approval' })
    expect(approval).toHaveTextContent('New schedule waiting for approval by Finance')
    expect(within(approval).queryByRole('link', { name: 'See the request' })).toBeNull()
    expect(within(approval).queryByRole('button', { name: 'Cancel request' })).toBeNull()
  })

  it('is offered to an owner, who decides by default after Finance', () => {
    renderWithMe(<RescheduleBanner s={pending(false)} />, testMe('owner'))
    expect(screen.getByRole('link', { name: 'See the request' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Cancel request' })).toBeNull()
  })
})

describe('Reschedule plan with other rights', () => {
  it('is not offered to a viewer, who has no ⋯ at all', () => {
    header(subscriptionFixture())
    expect(screen.queryByRole('button', { name: 'More actions for SUB-0142' })).toBeNull()
  })
})
