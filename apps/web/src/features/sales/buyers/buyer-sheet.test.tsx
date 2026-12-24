import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { BuyerSheet } from './buyer-sheet'
import { contactFixture, matchFixture } from './buyers.fixture'

const api = vi.hoisted(() => ({
  buyers: { create: vi.fn(), update: vi.fn() },
  contacts: { match: vi.fn(), get: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
  useRouter: () => ({ navigate: vi.fn() }),
  Link: ({ children }: { children: ReactNode }) => <a href="/contacts">{children}</a>,
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { sales: api },
}))

holdNetwork()
beforeEach(() => {
  vi.clearAllMocks()
  // The vendor's number matches; any other doesn't.
  api.contacts.match.mockImplementation(async (input: { phone?: string }) => ({
    matches: input.phone === '+2348030004101' ? [matchFixture()] : [],
  }))
  api.buyers.create.mockResolvedValue({ ...contactFixture({ name: 'Musa Bello' }), kept: [] })
})

describe('Add buyer', () => {
  it('saves normally after Create anyway once the typo that matched is fixed', async () => {
    renderWithMe(<BuyerSheet open mode="add" contact={null} onClose={vi.fn()} />, testMe('sales'))
    await userEvent.type(screen.getByLabelText('Full name'), 'Musa Bello')
    await userEvent.selectOptions(screen.getByLabelText('Country of residence'), 'NG')
    const phone = screen.getByLabelText('Phone (WhatsApp)')
    await userEvent.type(phone, '0803 000 4101')
    await userEvent.tab()
    await userEvent.click(await screen.findByRole('button', { name: 'Create anyway' }))
    await userEvent.type(screen.getByLabelText('Why?'), 'A different Musa')

    await userEvent.clear(phone)
    await userEvent.type(phone, '0803 000 4109')
    await userEvent.tab()
    // The new number is checked (Save waits for it) and matches no one.
    const save = screen.getByRole('button', { name: 'Save buyer' })
    await waitFor(() => expect(save).toBeEnabled())
    expect(screen.queryByLabelText('Why?')).toBeNull()

    await userEvent.click(save)
    await waitFor(() => expect(api.buyers.create).toHaveBeenCalledTimes(1))
    const sent = api.buyers.create.mock.calls[0]?.[0] as Record<string, unknown>
    expect(sent.phone).toBe('+2348030004109')
    expect(sent.duplicateOverride).toBeUndefined()
  }, 15_000)

  it('sends Create anyway naming no one when every match is hidden', async () => {
    api.contacts.match.mockResolvedValue({
      matches: [matchFixture({ id: null, name: null, roles: [], canOpen: false })],
    })
    renderWithMe(<BuyerSheet open mode="add" contact={null} onClose={vi.fn()} />, testMe('sales'))
    await userEvent.type(screen.getByLabelText('Full name'), 'Musa Bello')
    await userEvent.selectOptions(screen.getByLabelText('Country of residence'), 'NG')
    await userEvent.type(screen.getByLabelText('Phone (WhatsApp)'), '0803 000 4101')
    await userEvent.tab()
    await userEvent.click(await screen.findByRole('button', { name: 'Create anyway' }))
    await userEvent.type(screen.getByLabelText('Why?'), 'A different Musa')
    await userEvent.click(screen.getByRole('button', { name: 'Save buyer' }))
    await waitFor(() =>
      expect(api.buyers.create).toHaveBeenCalledWith(
        expect.objectContaining({
          duplicateOverride: { reason: 'A different Musa', contactIds: [] },
        }),
      ),
    )
  }, 15_000)
})
