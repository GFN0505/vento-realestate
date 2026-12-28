import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { RATE_ID, rateRow } from './fx.fixture'
import { useRemoveRate } from './use-remove-rate'

const api = vi.hoisted(() => ({ add: vi.fn(), remove: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, accounting: { fx: { rates: api } } } }
})
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  api.add.mockReset()
  api.remove.mockReset()
  toast.success.mockReset()
  toast.error.mockReset()
})

const row = rateRow({ rate: '1397.253400', note: 'desk rate', version: 4 })
const onWithdraw = vi.fn()

function Harness() {
  const { remove, busy } = useRemoveRate(onWithdraw)
  return (
    <button type="button" onClick={() => void remove(row, null)}>
      {busy.has(row.id) ? 'busy' : 'remove'}
    </button>
  )
}

async function removeIt() {
  renderWithMe(<Harness />, testMe('finance'))
  await userEvent.click(screen.getByRole('button'))
}

const refusal = (reason: string, message: string) =>
  new ORPCError('CONFLICT', { message, data: { reason } })

describe('Remove and Undo', () => {
  it('removes at the version on screen, and Undo adds back the same decimal string and note', async () => {
    api.remove.mockResolvedValue(undefined)
    api.add.mockResolvedValue(row)
    await removeIt()
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(api.remove).toHaveBeenCalledWith({ id: RATE_ID, version: 4 })
    toast.success.mock.calls[0]?.[1].action.onClick()
    await waitFor(() =>
      expect(toast.success).toHaveBeenLastCalledWith('CBN GBP rate for 24 Dec 2026 added back'),
    )
    expect(api.add).toHaveBeenCalledWith({
      currency: 'GBP',
      date: '2026-12-24',
      rate: '1397.253400',
      source: 'cbn_official',
      note: 'desk rate',
      confirmJump: true,
    })
  })

  it('says why Undo couldn’t, when someone added the day’s rate meanwhile', async () => {
    const words = "There's already a CBN GBP rate for 24 Dec 2026: ₦1,980.00. Correct it instead."
    api.remove.mockResolvedValue(undefined)
    api.add.mockRejectedValue(refusal('rate_exists', words))
    await removeIt()
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    toast.success.mock.calls[0]?.[1].action.onClick()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(words))
  })

  it('offers Withdraw when a record used it meanwhile', async () => {
    const words =
      "RCT-0031 used this rate, so it can't be changed. Withdraw it and add the right one."
    api.remove.mockRejectedValue(refusal('rate_used', words))
    await removeIt()
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.error.mock.calls[0]?.[0]).toBe(words)
    toast.error.mock.calls[0]?.[1].action.onClick()
    expect(onWithdraw).toHaveBeenCalledWith(row)
    expect(toast.success).not.toHaveBeenCalled()
  })

  it.each([
    ['stale', 'Someone changed this rate. Check it and try again.'],
    ['rate_withdrawn', 'This rate was withdrawn on 2 Jan 2027. Add the right rate instead.'],
  ])('says %s in words and frees the ⋯', async (reason, words) => {
    api.remove.mockRejectedValue(refusal(reason, words))
    await removeIt()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(words))
    expect(screen.getByRole('button')).toHaveTextContent('remove')
  })
})
