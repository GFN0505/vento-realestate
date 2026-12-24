import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { subscriptionFixture } from '../subscription.fixture'
import { tundeStart } from './reschedule.fixture'
import { RescheduleSheet } from './reschedule-sheet'
import { SHEET_COPY } from './reschedule-words'
import { rescheduleStartQuery } from './use-reschedule'

const api = vi.hoisted(() => ({ start: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  const { createTanstackQueryUtils } = await import('@orpc/tanstack-query')
  const client = { ...real.client, sales: { reschedules: { start: api.start } } }
  const mocked = createTanstackQueryUtils(client as unknown as typeof real.client)
  // Only the sales reads come from the mock; `account.me` and the rest stay real.
  const orpc = new Proxy(real.orpc, {
    get: (target, key) => (key === 'sales' ? mocked.sales : Reflect.get(target, key)),
  })
  return { ...real, client, orpc }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/lib/use-sheet-guard', () => ({
  useSheetGuard: () => ({
    asking: false,
    ask: vi.fn(),
    keepEditing: vi.fn(),
    discard: vi.fn(),
    release: vi.fn(),
  }),
}))

holdNetwork()
beforeEach(() => {
  toast.info.mockReset()
  api.start.mockReset()
})

const s = subscriptionFixture({ id: tundeStart().subscription.id, can: { reschedule: true } })
const AGAIN = '01900000-0000-7000-8000-0000000000f9'

/** The start read answers with this oRPC error. */
function failWith(code: string, status: number) {
  api.start.mockRejectedValue(new ORPCError(code, { status }))
}

function openSheet(again?: string) {
  const onClose = vi.fn()
  const onAgainGone = vi.fn()
  renderWithMe(
    <RescheduleSheet open s={s} again={again} onClose={onClose} onAgainGone={onAgainGone} />,
    testMe('sales'),
  )
  return { onClose, onAgainGone }
}

// A server failure is retried once (a second or so) before the alert.
const slow = { timeout: 4000 }

describe('when the schedule can’t load', () => {
  it('says so in an alert with Try again, and Keep schedule closes', {
    timeout: 8000,
  }, async () => {
    failWith('INTERNAL_SERVER_ERROR', 500)
    const { onClose } = openSheet()
    expect(await screen.findByRole('alert', {}, slow)).toHaveTextContent(SHEET_COPY.loadError)
    expect(screen.getByRole('button', { name: SHEET_COPY.tryAgain })).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Keep schedule' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('starts afresh when Ask again’s request can’t be used, saying so once', async () => {
    failWith('NOT_FOUND', 404)
    const { onAgainGone } = openSheet(AGAIN)
    await waitFor(() => expect(onAgainGone).toHaveBeenCalledTimes(1))
    expect(toast.info).toHaveBeenCalledWith(SHEET_COPY.againGone)
    expect(screen.queryByText(SHEET_COPY.loadError)).toBeNull()
  })

  it('treats a server failure on Ask again as a load error, not a refusal', {
    timeout: 8000,
  }, async () => {
    failWith('INTERNAL_SERVER_ERROR', 500)
    const { onAgainGone } = openSheet(AGAIN)
    expect(await screen.findByRole('alert', {}, slow)).toHaveTextContent(SHEET_COPY.loadError)
    expect(onAgainGone).not.toHaveBeenCalled()
  })
})

describe('the start read’s retry', () => {
  const retry = rescheduleStartQuery(s.id, undefined).retry as (n: number, e: Error) => boolean

  it('retries a lost connection once', () => {
    expect(retry(0, new Error('Failed to fetch'))).toBe(true)
    expect(retry(1, new Error('Failed to fetch'))).toBe(false)
  })

  it('never retries a refusal', () => {
    expect(retry(0, new ORPCError('NOT_FOUND'))).toBe(false)
  })
})
