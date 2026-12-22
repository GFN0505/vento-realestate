import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { costId } from '../boq.fixture'
import { LastRequestNote, lastRequestLine } from './last-request'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, search }: { children: ReactNode; search: { tab?: string; id: string } }) => (
    <a href={`/approvals?tab=${search.tab}&id=${search.id}`}>{children}</a>
  ),
}))

const REQUEST = costId(900)
const ended = { requestId: REQUEST, comment: null, by: null, at: '2026-12-09T13:30:00.000Z' }

describe('an import whose request ended without running', () => {
  it('names who rejected it and what they said', () => {
    expect(
      lastRequestLine({
        ...ended,
        status: 'rejected',
        by: { name: 'Olumide Bankole' },
        comment: 'Bill 5 double-counts the kerbs',
      }),
    ).toBe('Rejected by Olumide Bankole: “Bill 5 double-counts the kerbs”')
    expect(lastRequestLine({ ...ended, status: 'rejected', by: { name: 'Olumide Bankole' } })).toBe(
      'Rejected by Olumide Bankole.',
    )
  })

  it('says when it ran out, or that the maker cancelled it', () => {
    expect(lastRequestLine({ ...ended, status: 'expired' })).toBe(
      "The approval ran out on 9 Dec 2026. Send it again when you're ready.",
    )
    expect(lastRequestLine({ ...ended, status: 'cancelled', by: { name: 'Kunle Ojo' } })).toBe(
      'You cancelled the request.',
    )
  })

  it('links to the request in My requests', () => {
    render(<LastRequestNote last={{ ...ended, status: 'expired' }} />)
    expect(screen.getByRole('link', { name: 'See the request' })).toHaveAttribute(
      'href',
      `/approvals?tab=mine&id=${REQUEST}`,
    )
  })
})
