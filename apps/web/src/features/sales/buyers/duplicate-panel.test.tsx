import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ContactMatch } from '@vento/shared'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { matchFixture } from './buyers.fixture'
import { DuplicatePanel } from './duplicate-panel'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children, params }: { children: ReactNode; params: { contactId: string } }) => (
    <a href={`/contacts/${params.contactId}`}>{children}</a>
  ),
}))

function panel(matches: ContactMatch[], overriding = false) {
  const props = {
    id: 'f',
    matches,
    onUse: vi.fn(),
    using: null,
    overriding,
    onOverride: vi.fn(),
    reason: '',
    onReason: vi.fn(),
    reasonError: undefined,
    onLeave: vi.fn(),
  }
  render(<DuplicatePanel {...props} />)
  return props
}

describe('DuplicatePanel', () => {
  it('offers Use for a vendor, adding the buyer role, and Create anyway', async () => {
    const props = panel([matchFixture()])
    expect(
      screen.getByText('This phone number belongs to BUA Distributors Ltd (vendor).'),
    ).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Use BUA Distributors Ltd' }))
    expect(props.onUse).toHaveBeenCalledWith(matchFixture())
    await userEvent.click(screen.getByRole('button', { name: 'Create anyway' }))
    expect(props.onOverride).toHaveBeenCalledWith(true)
  })

  it('opens a buyer instead of adding them again', () => {
    panel([
      matchFixture({
        name: 'Chidi Eze',
        kind: 'individual',
        matchedOn: ['email'],
        roles: ['buyer'],
        buyerSince: '2026-10-12T09:00:00.000Z',
      }),
    ])
    expect(screen.getByText('This email belongs to Chidi Eze (buyer since 12 Oct).')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open Chidi Eze' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull()
  })

  it("names nobody the viewer can't open, offers nothing to open, and still lets them create anyway", () => {
    panel([matchFixture({ id: null, name: null, roles: [], canOpen: false })])
    expect(screen.getByText('This phone number belongs to another contact.')).toBeVisible()
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByRole('button', { name: 'Create anyway' })).toBeVisible()
  })

  it('offers only Use for an RC number, which is unique', () => {
    panel([matchFixture({ matchedOn: ['rc_number'], canCreateAnyway: false })])
    expect(screen.queryByRole('button', { name: 'Create anyway' })).toBeNull()
    expect(screen.getByText('RC numbers are unique, so use the company that has it.')).toBeVisible()
  })

  it('asks why once Create anyway is chosen', () => {
    panel([matchFixture()], true)
    expect(screen.getByLabelText('Why?')).toBeVisible()
  })
})
