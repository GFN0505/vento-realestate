import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { RescheduleBanner } from './reschedule-banner'

const api = vi.hoisted(() => ({ cancel: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, approvals: { cancel: api.cancel } } }
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

holdNetwork()

const pending = {
  requestId: '01900000-0000-7000-8000-0000000000f2',
  waitingFor: 'Finance',
  isOwn: true,
  requestedAt: '2026-12-20T09:00:00.000Z',
  askedBy: 'Grace Umeh',
}

describe('Cancel request on the waiting banner', () => {
  it('cancels and puts focus on the sale’s ⋯, as the banner leaves', async () => {
    api.cancel.mockResolvedValue({})
    renderWithMe(
      <>
        <h1>SUB-0098</h1>
        <button type="button" aria-label="More actions for SUB-0098" />
        <RescheduleBanner s={{ pendingReschedule: pending }} />
      </>,
      testMe('sales'),
    )
    await userEvent.setup().click(screen.getByRole('button', { name: 'Cancel request' }))
    expect(api.cancel).toHaveBeenCalledWith({ id: pending.requestId })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'More actions for SUB-0098' })).toHaveFocus(),
    )
  })

  it('falls back to the page title when there is no ⋯', async () => {
    api.cancel.mockResolvedValue({})
    renderWithMe(
      <>
        <h1>SUB-0098</h1>
        <RescheduleBanner s={{ pendingReschedule: pending }} />
      </>,
      testMe('sales'),
    )
    await userEvent.setup().click(screen.getByRole('button', { name: 'Cancel request' }))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'SUB-0098' })).toHaveFocus())
  })
})
