import { screen } from '@testing-library/react'
import type { Me } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { booksQuery } from './books/books-queries'
import { books } from './books/opening/opening.fixture'
import { BooksNotice } from './books-notice'
import { status } from './journals/journals.fixture'

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    search: _,
    preload: __,
    ...rest
  }: {
    to: string
    search?: unknown
    preload?: string
    children: ReactNode
  }) => <a href={to} {...rest} />,
}))

holdNetwork()

const ledger = { features: [{ key: 'finance.ledger' as const, earlyAccess: true }] }
const finance = testMe('finance', ledger)
/** Accounting view without edit: sees the books, can't start them. */
const reader: Me = (() => {
  const me = testMe('finance', ledger)
  if (!me.member) throw new Error('testMe always has a member')
  return {
    ...me,
    member: { ...me.member, permissions: { ...me.member.permissions, accounting: ['view'] } },
  }
})()

describe('Books notice', () => {
  it('says the books have not started, with Start the books for someone who can', () => {
    renderWithMe(<BooksNotice books={status({ state: 'not_started', catchUp: null })} />, finance)
    expect(
      screen.getByText("Victoria Gardens Dev. Ltd's books haven't started in Vento Real Estate."),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'Start the books' })).toHaveAttribute(
      'href',
      '/finance/accounting/books',
    )
  })

  it('tells someone who can only read where the books are started', () => {
    renderWithMe(<BooksNotice books={status({ state: 'not_started', catchUp: null })} />, reader)
    expect(screen.queryByRole('link', { name: 'Start the books' })).toBeNull()
    expect(screen.getByText('Ask your accountant to start them in Books settings.')).toBeVisible()
  })

  it('says opening balances wait for approval', () => {
    renderWithMe(<BooksNotice books={status({ state: 'sent', catchUp: null })} />, finance)
    expect(
      screen.getByText(
        "Opening balances for Victoria Gardens Dev. Ltd are waiting for approval. Nothing posts until they're approved.",
      ),
    ).toBeVisible()
  })

  it('counts the records still posting, from Books settings’ live read', () => {
    const posting = status({
      state: 'posting',
      catchUp: { total: 214, done: 100, through: '2026-12-08', finished: false, stopped: null },
    })
    renderWithMe(<BooksNotice books={posting} />, finance, undefined, (queryClient) =>
      queryClient.setQueryData(
        booksQuery(posting.entityId).queryKey,
        books({
          state: 'started',
          catchUp: { total: 214, done: 120, through: '2026-12-10', finished: false, stopped: null },
        }),
      ),
    )
    expect(
      screen.getByText(
        "Still posting records since 1 Dec 2026 · 120 of 214. Figures will change until it's done.",
      ),
    ).toBeVisible()
  })

  it('says where posting stopped and how many records are missing', () => {
    const stopped = status({
      state: 'stopped',
      catchUp: {
        total: 214,
        done: 120,
        through: '2026-12-10',
        finished: false,
        stopped: { at: '2026-12-24T10:00:00.000Z', label: 'receipt RCT-0057', message: 'x' },
      },
    })
    renderWithMe(<BooksNotice books={stopped} />, finance)
    expect(
      screen.getByText(
        /^Posting stopped at receipt RCT-0057, so these figures are missing 94 records\./,
      ),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open Books settings' })).toBeVisible()
  })

  it('says nothing once the books are ready', () => {
    const { container } = renderWithMe(<BooksNotice books={status()} />, finance)
    expect(container).not.toHaveTextContent(/./)
  })
})
