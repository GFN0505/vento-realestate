import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { previewFixture } from './pay.fixture'
import { PayWhtBlock } from './pay-wht-block'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, search }: { children: React.ReactNode; search?: { sheet?: string } }) => (
    <a href={`/vendors?sheet=${search?.sheet ?? ''}`}>{children}</a>
  ),
}))

const real = window.matchMedia
beforeEach(() => {
  // A phone: every query matches.
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
})
afterEach(() => {
  window.matchMedia = real
})

const [goods] = previewFixture().lines
if (!goods) throw new Error('The preview fixture has no line')
const two = previewFixture({
  wht: '417000.00',
  lines: [
    goods,
    {
      ...goods,
      position: 2,
      category: 'professional_services',
      rate: '5.0000',
      amount: '25000.00',
    },
  ],
})

const props = (
  patch: Partial<ComponentProps<typeof PayWhtBlock>> = {},
): ComponentProps<typeof PayWhtBlock> => ({
  preview: previewFixture(),
  current: true,
  idleText: null,
  loading: false,
  failed: false,
  onRetry: () => {},
  refusalAtField: false,
  vendorId: '0193a000-0000-7000-8000-000000000b01',
  ...patch,
})

const missing = previewFixture({
  refusal: {
    reason: 'wht_rule_missing',
    message: 'No WHT rate for supply of goods on 29 Dec 2026.',
  },
})

describe('WHT block', () => {
  it('says what to fix while the amount or day can’t be read', () => {
    render(<PayWhtBlock {...props({ idleText: 'Fix the date to see the WHT kept back.' })} />)
    expect(screen.getByText('Fix the date to see the WHT kept back.')).toBeVisible()
  })

  it('shows a refusal for what is typed now, and never an earlier answer’s', () => {
    const { rerender } = render(<PayWhtBlock {...props({ preview: missing })} />)
    expect(screen.getByText(/No WHT rate for supply of goods/)).toBeVisible()
    rerender(<PayWhtBlock {...props({ preview: missing, current: false, loading: true })} />)
    expect(screen.queryByText(/No WHT rate for supply of goods/)).toBeNull()
  })

  it('links the no-TIN note to the vendor’s tax details', () => {
    const noTin = previewFixture({
      notes: ['No TIN: WHT doubled. Add BUA Distributors Ltd’s TIN to withhold 2%.'],
    })
    render(<PayWhtBlock {...props({ preview: noTin })} />)
    expect(screen.getByRole('link', { name: 'Add their tax ID' })).toHaveAttribute(
      'href',
      '/vendors?sheet=tax',
    )
  })
})

describe('WHT on a phone', () => {
  it('shows the total, then each line behind Show lines', async () => {
    const user = userEvent.setup()
    render(<PayWhtBlock {...props({ preview: two })} />)
    expect(screen.getByText('₦417,000.00')).toBeVisible()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show lines' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'Hide lines' }))
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })
})
