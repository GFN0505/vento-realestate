import { act, fireEvent, screen } from '@testing-library/react'
import type { SubscriptionDetail } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { RequerySheet } from './requery-sheet'

const api = vi.hoisted(() => ({ requery: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, paystack: api } }
})
vi.mock('@tanstack/react-router', () => ({ Link: () => null }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

holdNetwork()
beforeEach(() => {
  vi.clearAllMocks()
  // 14:22 in Lagos.
  vi.useFakeTimers({ now: new Date('2026-12-30T13:22:00.000Z'), shouldAdvanceTime: true })
})
afterEach(() => {
  vi.useRealTimers()
})

const sale = (id: string) =>
  ({
    id,
    number: 'SUB-0142',
    subscribedOn: '2026-06-01',
    currency: 'NGN',
    buyer: { id: 'b', name: 'Adaeze Okonkwo' },
  }) as SubscriptionDetail
const open = (s: SubscriptionDetail) =>
  renderWithMe(<RequerySheet open s={s} onClose={vi.fn()} />, testMe('finance'))
const button = () => screen.getByRole('button', { name: 'Ask Paystack' })
const ask = () => act(async () => void fireEvent.click(button()))
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

describe("Paystack's ten-minute wait", () => {
  it('gives the button back once ten minutes have passed', async () => {
    api.requery.mockResolvedValue({ status: 'asked' })
    open(sale('0190a0c0-0000-7000-8000-000000009001'))
    await ask()
    await pass(9 * 60_000)
    expect(button()).toBeDisabled()
    await pass(61_000)
    expect(button()).toBeEnabled()
  })

  it('still holds the button, with the time, when the sheet is opened again', async () => {
    api.requery.mockResolvedValue({ status: 'asked' })
    const s = sale('0190a0c0-0000-7000-8000-000000009002')
    const first = open(s)
    await ask()
    first.unmount()
    open(s)
    expect(button()).toBeDisabled()
    expect(
      screen.getByText('Paystack can be asked once every 10 minutes. Try again at 14:32.'),
    ).toBeVisible()
  })

  it('does not hold another sale', async () => {
    api.requery.mockResolvedValue({ status: 'asked' })
    const first = open(sale('0190a0c0-0000-7000-8000-000000009003'))
    await ask()
    first.unmount()
    open(sale('0190a0c0-0000-7000-8000-000000009004'))
    expect(button()).toBeEnabled()
  })
})
