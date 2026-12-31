import { ORPCError } from '@orpc/client'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { PaymentsFact } from './payments-fact'
import { NO_SETTLEMENTS } from './paystack.fixture'
import { usePaystackActions } from './use-paystack-actions'

const api = vi.hoisted(() => ({ retryEvents: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, paystack: api } }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

function Fact() {
  const actions = usePaystackActions()
  return (
    <dl>
      <PaymentsFact
        payments={{ lastReceiptAt: null, stuck: 2, settlements: NO_SETTLEMENTS }}
        entityId="vg"
        actions={actions}
      />
    </dl>
  )
}
const press = async () => {
  renderWithMe(<Fact />, testMe('finance'))
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
}

describe("Try again on payments Paystack couldn't confirm", () => {
  it.each([
    [1, 'Checking 1 payment with Paystack again'],
    [2, 'Checking 2 payments with Paystack again'],
  ])('says how many are being checked (%i)', async (queued, notice) => {
    api.retryEvents.mockResolvedValue({ queued })
    await press()
    expect(api.retryEvents).toHaveBeenCalledWith({ entityId: 'vg' })
    expect(toast.success).toHaveBeenCalledWith(notice)
  })

  it('shows the server’s refusal and can be pressed again', async () => {
    api.retryEvents.mockRejectedValue(
      new ORPCError('FORBIDDEN', { message: 'Only Finance can try these again.' }),
    )
    await press()
    expect(toast.error).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
  })
})
