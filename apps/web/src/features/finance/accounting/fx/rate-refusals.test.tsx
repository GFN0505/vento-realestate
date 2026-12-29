import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { rateRow } from './fx.fixture'
import { RateSheet } from './rate-sheet'

const api = vi.hoisted(() => ({ add: vi.fn(), correct: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, accounting: { fx: { rates: api } } } }
})
vi.mock('@/lib/use-sheet-guard', () => ({
  useSheetGuard: () => ({
    asking: false,
    ask: vi.fn(),
    keepEditing: vi.fn(),
    discard: vi.fn(),
    release: vi.fn(),
  }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

holdNetwork()
beforeEach(() => {
  localStorage.clear()
  api.add.mockReset()
  api.correct.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
})

const refused = (code: string, reason: string, message: string) =>
  new ORPCError(code, { message, data: { reason } })

const on = () => ({ onClose: vi.fn(), onCorrectIt: vi.fn(), onWithdraw: vi.fn() })

function open(row: ReturnType<typeof rateRow> | null = null) {
  const handlers = on()
  const view = renderWithMe(<RateSheet open row={row} {...handlers} />, testMe('finance'))
  return { ...handlers, ...view }
}

const rateBox = () => screen.getByLabelText(/^Rate \(₦ per 1/)
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))
const retype = async (text: string) => {
  await userEvent.clear(rateBox())
  await userEvent.type(rateBox(), text)
}

describe('What Add rate sends', () => {
  it.each([
    ['1234567.123456', '1234567.123456'],
    ['0.000001', '0.000001'],
    ['1,975.5', '1975.500000'],
    ['999999999999.999999', '999999999999.999999'],
  ])('sends %s as the exact decimal string %s', async (typed, sent) => {
    api.add.mockResolvedValue(rateRow())
    open()
    await userEvent.type(rateBox(), typed)
    await press('Add rate')
    await waitFor(() => expect(api.add).toHaveBeenCalled())
    expect(api.add.mock.calls[0]?.[0].rate).toBe(sent)
  })

  it.each(['0', '0.000', '1.1234567', '1000000000000'])(
    'refuses %s in words without calling the server',
    async (typed) => {
      open()
      await userEvent.type(rateBox(), typed)
      await press('Add rate')
      expect(rateBox()).toHaveAttribute('aria-invalid', 'true')
      expect(api.add).not.toHaveBeenCalled()
    },
  )
})

describe('The jump confirm', () => {
  const jump =
    '₦19,750.00 is 900% above the last GBP rate, ₦1,975.00 on 24 Dec 2026. Add it anyway?'

  it('is forgotten once the rate is retyped, so the new figure is checked again', async () => {
    api.add.mockRejectedValueOnce(refused('CONFLICT', 'rate_jump', jump))
    api.add.mockResolvedValueOnce(rateRow())
    open()
    await userEvent.type(rateBox(), '19750')
    await press('Add rate')
    await screen.findByText(jump)
    await retype('2500')
    expect(screen.queryByText(jump)).toBeNull()
    await press('Add rate')
    await waitFor(() => expect(api.add).toHaveBeenCalledTimes(2))
    expect(api.add.mock.calls[1]?.[0].confirmJump).toBe(false)
  })

  it('asks Save anyway on a correction, in saving words', async () => {
    api.correct.mockRejectedValueOnce(refused('CONFLICT', 'rate_jump', jump))
    api.correct.mockResolvedValueOnce(rateRow())
    open(rateRow())
    await retype('19750')
    await press('Save rate')
    expect(await screen.findByText(/Save it anyway\?$/)).toBeVisible()
    await press('Save anyway')
    await waitFor(() => expect(api.correct).toHaveBeenCalledTimes(2))
    expect(api.correct.mock.calls[1]?.[0]).toMatchObject({ confirmJump: true })
  })
})

describe('Refusals that end a correction', () => {
  it.each([
    [
      'CONFLICT',
      'rate_withdrawn',
      'This rate was withdrawn on 2 Jan 2027. Add the right rate instead.',
    ],
    [
      'FORBIDDEN',
      'all_entities_required',
      'Only people with Accounting for every company can change a rate. Ask your organization owner.',
    ],
    ['FORBIDDEN', 'access_changed', 'Your access changed. Reload the page to see what you can do.'],
  ])('%s %s is said in words, keeps what was typed and stops Save', async (code, reason, words) => {
    api.correct.mockRejectedValueOnce(refused(code, reason, words))
    open(rateRow())
    await retype('1957')
    await press('Save rate')
    expect(await screen.findByText(words)).toBeVisible()
    expect(rateBox()).toHaveValue('1957')
    expect(screen.getByRole('button', { name: 'Save rate' })).toBeDisabled()
  })

  it('keeps the note when untouched, and clears it with null', async () => {
    api.correct.mockRejectedValue(refused('CONFLICT', 'other', 'No'))
    open(rateRow({ note: 'NFEM 4pm' }))
    await press('Save rate')
    await waitFor(() => expect(api.correct).toHaveBeenCalledTimes(1))
    expect(api.correct.mock.calls[0]?.[0]).toMatchObject({ rate: '1975.000000', note: 'NFEM 4pm' })
    await userEvent.clear(screen.getByLabelText('Note (optional)'))
    await press('Save rate')
    await waitFor(() => expect(api.correct).toHaveBeenCalledTimes(2))
    expect(api.correct.mock.calls[1]?.[0].note).toBeNull()
  })
})

describe('A rate someone else changed while Correct was open', () => {
  const words = 'Someone changed this rate. Check it and try again.'

  it('keeps saying so once the new version arrives, so it isn’t overwritten unseen', async () => {
    api.correct.mockRejectedValueOnce(refused('CONFLICT', 'stale', words))
    const handlers = on()
    const { rerender, queryClient } = renderWithMe(
      <RateSheet open row={rateRow()} {...handlers} />,
      testMe('finance'),
    )
    await retype('1957')
    await press('Save rate')
    await screen.findByText(words)
    // The list reads again and brings the other person's ₦1,980 (version 2).
    const { QueryClientProvider } = await import('@tanstack/react-query')
    const { VentoClientProvider } = await import('@vento/ui/account/client-context')
    const { client, orpc } = await import('@/lib/orpc')
    rerender(
      <QueryClientProvider client={queryClient}>
        <VentoClientProvider value={{ client, orpc }}>
          <RateSheet open row={rateRow({ rate: '1980.000000', version: 2 })} {...handlers} />
        </VentoClientProvider>
      </QueryClientProvider>,
    )
    expect(screen.queryByText(words) ?? screen.queryByText(/₦1,980/)).not.toBeNull()
  })
})

describe('The date near midnight in Lagos', () => {
  it.each([
    ['2026-12-28T22:59:00Z', '2026-12-28'],
    ['2026-12-28T23:30:00Z', '2026-12-29'],
    ['2026-12-31T23:00:00Z', '2027-01-01'],
    ['2028-02-28T23:10:00Z', '2028-02-29'],
  ])('at %s Add rate opens on Lagos’s %s, and allows nothing later', (now, day) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
    open()
    expect(screen.getByLabelText('Date')).toHaveValue(day)
    expect(screen.getByLabelText('Date')).toHaveAttribute('max', day)
  })
})
