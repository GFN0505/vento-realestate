import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Me } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { takeAskQuestion } from '@/features/ask/ask-entry'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { CommandPalette } from './command-palette'
import { shellUi } from './shell-ui'

// The results chunk (every module's commands) isn't what's under test here.
vi.mock('./command-results', () => ({ CommandResults: () => null }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}))

holdNetwork()
beforeEach(() => {
  act(() => {
    shellUi.close('ask')
    shellUi.close('palette')
  })
  takeAskQuestion()
})

const withAsk = (me: Me): Me => ({ ...me, features: [{ key: 'ai.ask', earlyAccess: false }] })

async function typeInPalette(me: Me, text: string) {
  renderWithMe(<CommandPalette />, me)
  act(() => shellUi.open('palette'))
  const user = userEvent.setup()
  await user.type(await screen.findByRole('combobox'), text)
  return user
}

describe('⌘K and Ask', () => {
  it('asks the typed search on Tab, with a last row and the hint', async () => {
    const user = await typeInPalette(withAsk(testMe('owner')), 'How much is overdue?')
    expect(screen.getByRole('option', { name: /Ask “How much is overdue\?”/ })).toBeInTheDocument()
    expect(screen.getByText('Tab to ask')).toBeInTheDocument()
    await user.keyboard('{Tab}')
    expect(shellUi.isOpen('palette')).toBe(false)
    expect(shellUi.isOpen('ask')).toBe(true)
    expect(takeAskQuestion()).toBe('How much is overdue?')
  })

  it.each([
    ['Sales, who has no AI view', withAsk(testMe('sales'))],
    ['an owner without ai.ask', testMe('owner')],
  ])('leaves Tab alone for %s', async (_who, me) => {
    const user = await typeInPalette(me, 'overdue')
    expect(screen.queryByRole('option', { name: /Ask “/ })).toBeNull()
    expect(screen.queryByRole('option', { name: /^Open Ask/ })).toBeNull()
    await user.keyboard('{Tab}')
    expect(shellUi.isOpen('ask')).toBe(false)
  })

  it('offers nothing to ask while the search is empty', async () => {
    await typeInPalette(withAsk(testMe('owner')), '   ')
    expect(screen.queryByRole('option', { name: /Ask “/ })).toBeNull()
    expect(screen.queryByText('Tab to ask')).toBeNull()
  })

  it('opens Ask from its own row, first for "ask", and the footer says ↵ to ask', async () => {
    const user = await typeInPalette(withAsk(testMe('owner')), 'ask')
    const options = screen.getAllByRole('option')
    expect(options[0]).toHaveAccessibleName(/^Open Ask/)
    expect(options.at(-1)).toHaveAccessibleName(/^Ask “ask”/)
    expect(options[0]).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('↵ to ask')).toBeInTheDocument()
    await user.keyboard('{Enter}')
    expect(shellUi.isOpen('ask')).toBe(true)
    // Opened, not asked: nothing waits to be sent.
    expect(takeAskQuestion()).toBeNull()
  })

  it('lists Open Ask before anything is typed', async () => {
    await typeInPalette(withAsk(testMe('owner')), ' ')
    expect(screen.getByRole('option', { name: /^Open Ask/ })).toBeInTheDocument()
  })
})
