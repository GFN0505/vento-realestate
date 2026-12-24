import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PaymentSettings } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { RemindersSwitch } from './reminders-switch'

const api = vi.hoisted(() => ({ setReminders: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, finance: { settings: api } } }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  api.setReminders.mockReset()
  toast.success.mockReset()
})

const off: PaymentSettings = {
  remindersOn: false,
  changedByName: null,
  changedAt: null,
  buyersWithoutEmail: 3,
  canChange: true,
}

function show(settings: PaymentSettings) {
  renderWithMe(<RemindersSwitch />, testMe('finance'), undefined, (qc) =>
    qc.setQueryData(orpc.finance.settings.get.queryKey({ input: {} }), settings),
  )
}

describe('Automatic reminders', () => {
  it('asks before turning on, naming buyers without an email, then says it’s on', async () => {
    const user = userEvent.setup()
    api.setReminders.mockResolvedValue({
      ...off,
      remindersOn: true,
      changedByName: 'Aisha Bello',
      changedAt: '2026-12-15T09:00:00.000Z',
    })
    show(off)
    expect(screen.getByText('3 buyers have no email, so they won’t get reminders.')).toBeVisible()
    await user.click(screen.getByRole('switch', { name: 'Automatic reminders' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Turn on automatic reminders?' })
    expect(dialog).toHaveTextContent(
      'Buyers will see these balances. Check imported balances first.',
    )
    expect(api.setReminders).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Turn on reminders' }))
    expect(api.setReminders).toHaveBeenCalledWith({ on: true })
    expect(toast.success).toHaveBeenCalledWith('Automatic reminders on')
    expect(await screen.findByText('Turned on by Aisha Bello on 15 Dec 2026')).toBeVisible()
    expect(screen.getByRole('switch', { name: 'Automatic reminders' })).toBeChecked()
  })

  it('keeps reminders off when the confirm is cancelled', async () => {
    const user = userEvent.setup()
    show(off)
    await user.click(screen.getByRole('switch', { name: 'Automatic reminders' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(api.setReminders).not.toHaveBeenCalled()
    expect(screen.getByRole('switch', { name: 'Automatic reminders' })).not.toBeChecked()
  })

  it('turns off at once, without asking', async () => {
    const user = userEvent.setup()
    api.setReminders.mockResolvedValue({
      ...off,
      changedByName: 'Aisha Bello',
      changedAt: '2026-12-16T09:00:00.000Z',
    })
    show({ ...off, remindersOn: true })
    await user.click(screen.getByRole('switch', { name: 'Automatic reminders' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(api.setReminders).toHaveBeenCalledWith({ on: false })
    expect(toast.success).toHaveBeenCalledWith('Automatic reminders off')
  })

  it('is read-only without Finance edit with every company, and says who can change it', () => {
    show({ ...off, canChange: false, buyersWithoutEmail: 0 })
    expect(screen.getByRole('switch', { name: 'Automatic reminders' })).toBeDisabled()
    expect(
      screen.getByText('Only Finance with access to every company can turn reminders on or off.'),
    ).toBeVisible()
    expect(screen.queryByText(/have no email/)).toBeNull()
  })
})
