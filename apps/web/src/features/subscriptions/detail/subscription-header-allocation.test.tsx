import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { allocatedFixture, subscriptionFixture } from './subscription.fixture'
import { SubscriptionHeader } from './subscription-header'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))

const header = (s = subscriptionFixture(), onAllocate: (() => void) | null = vi.fn()) =>
  render(
    <SubscriptionHeader
      s={s}
      onExtend={null}
      onShare={vi.fn()}
      sharing={false}
      onAllocate={onAllocate}
    />,
  )

describe('the subscription header’s allocation', () => {
  it('makes Issue allocation letter the primary action when the sale is ready', async () => {
    const user = userEvent.setup()
    const onAllocate = vi.fn()
    header(subscriptionFixture(), onAllocate)
    await user.click(screen.getByRole('button', { name: 'Issue allocation letter' }))
    expect(onAllocate).toHaveBeenCalled()
  })

  it('turns it off with the reason underneath when the sale is not ready', () => {
    header(
      subscriptionFixture({
        allocation: {
          state: 'not_ready',
          reason: 'below_threshold',
          reasonText: '38% paid · allocation from 50%',
        },
        can: { allocate: false },
      }),
    )
    const button = screen.getByRole('button', { name: 'Issue allocation letter' })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription('38% paid · allocation from 50%')
  })

  it('is not offered to someone without Sales edit', () => {
    header(subscriptionFixture(), null)
    expect(screen.queryByRole('button', { name: 'Issue allocation letter' })).toBeNull()
  })

  it('shows "Allocated 15 Dec 2026" once allocated, with no button', () => {
    header(allocatedFixture())
    expect(screen.getByText('Allocated 15 Dec 2026')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Issue allocation letter' })).toBeNull()
  })
})
