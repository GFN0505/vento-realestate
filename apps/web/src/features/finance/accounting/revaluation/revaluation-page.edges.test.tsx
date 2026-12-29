import { ORPCError } from '@orpc/client'
import type { QueryClient } from '@tanstack/react-query'
import { act, screen, within } from '@testing-library/react'
import {
  notReachedMessage,
  type RevaluationCompany,
  type RevaluationPreview,
  revaluationBeforeBooksMessage,
  revaluationTooLargeMessage,
} from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { COMPANY_ID, company, preview, run } from './revaluation.fixture'
import { RevaluationPage } from './revaluation-page'
import { revaluationCompanyQuery, revaluationPreviewQuery } from './revaluation-queries'

const router = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  navigate: vi.fn((_: { search: (p: object) => object }) => Promise.resolve()),
}))
vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({ useSearch: () => router.search, useNavigate: () => router.navigate }),
  useRouter: () => ({ history: { location: { state: {} }, back: () => {} } }),
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))

/** The preview refused outright by the server (a BAD_REQUEST, not an answer with `blocked`). */
const refused = vi.hoisted(() => ({ error: null as Error | null }))
vi.mock('./revaluation-queries', async (importOriginal) => {
  const real = await importOriginal<typeof import('./revaluation-queries')>()
  return {
    ...real,
    revaluationPreviewQuery: (input: Parameters<typeof real.revaluationPreviewQuery>[0]) =>
      refused.error
        ? {
            ...real.revaluationPreviewQuery(input),
            queryFn: () => Promise.reject(refused.error),
            retry: false,
          }
        : real.revaluationPreviewQuery(input),
  }
})

holdNetwork()
beforeEach(() => {
  router.navigate.mockClear()
  refused.error = null
})

const finance = testMe('finance', { features: [{ key: 'finance.ledger', earlyAccess: true }] })

function open(
  o: { c?: RevaluationCompany; p?: RevaluationPreview; search?: Record<string, unknown> } = {},
) {
  const c = o.c ?? company()
  const p = o.p ?? preview()
  router.search = o.search ?? {}
  let client: QueryClient | undefined
  renderWithMe(<RevaluationPage entityId={COMPANY_ID} />, finance, undefined, (qc) => {
    client = qc
    qc.setQueryData(revaluationCompanyQuery(COMPANY_ID).queryKey, c)
    if (!refused.error) {
      const input = { entityId: COMPANY_ID, on: p.on, rates: [] }
      qc.setQueryData(revaluationPreviewQuery(input).queryKey, p)
    }
  })
  return { client: () => client as QueryClient }
}

const post = () => screen.getByRole('button', { name: 'Post revaluation' })

describe('Revaluation, the date after posting', () => {
  it('stays on the date on screen when its run lands and the address names no date', async () => {
    const { client } = open()
    expect(screen.getByLabelText('Date')).toHaveValue('2026-10-31')
    const [november, october] = company().dates
    // What the company read returns once October has been posted (from ⌘K: no `on` in the address).
    act(() => {
      client().setQueryData(
        revaluationCompanyQuery(COMPANY_ID).queryKey,
        company({
          dates: [november as never, { ...(october as never as object), lastRun: run() } as never],
          history: [run()],
        }),
      )
    })
    await act(() => new Promise((r) => setTimeout(r, 0)))
    expect(screen.getByLabelText('Date')).toHaveValue('2026-10-31')
  })
})

describe('Revaluation, refusals in words', () => {
  it.each([
    [
      'before_books',
      revaluationBeforeBooksMessage('Parkview Residences SPV Ltd', '2026-10-01', '2026-10-31'),
    ],
    ['not_reached', notReachedMessage('2026-10-31')],
    ['too_large', revaluationTooLargeMessage('Bank: Access GBP ··7890', 'GBP')],
  ] as const)('%s keeps Post off with the reason linked to it', (blocked, message) => {
    open({ p: preview({ blocked, message }) })
    expect(post()).toHaveAttribute('aria-disabled', 'true')
    expect(post()).toHaveAccessibleDescription(message)
  })

  it('too many balances is said in the server’s words, not as a connection problem', async () => {
    const message =
      'This company has 5,001 foreign balances. Vento Real Estate revalues up to 5,000 at a time. Ask Vento Real Estate support.'
    refused.error = new ORPCError('BAD_REQUEST', { message, data: { reason: 'too_many_rows' } })
    open()
    expect(await screen.findByText(message)).toBeVisible()
  })
})

describe('Revaluation at the books’ start', () => {
  const start = () =>
    preview({
      on: '2026-09-30',
      kind: 'start',
      label: 'the start, 30 Sep 2026',
      offsetAccount: '3200 Opening balance equity',
    })

  it('is offered in Date, and its total goes to Opening balance equity', () => {
    open({
      search: { on: '2026-09-30' },
      c: company({
        dates: [
          ...company().dates,
          { on: '2026-09-30', kind: 'start', label: 'the start, 30 Sep 2026', lastRun: null },
        ],
      }),
      p: start(),
    })
    const date = screen.getByLabelText('Date')
    expect(date).toHaveValue('2026-09-30')
    expect(
      within(date).getByRole('option', { name: 'At the start, 30 Sep 2026' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Gain ₦54,000.00 to 3200 Opening balance equity')).toBeVisible()
  })
})
