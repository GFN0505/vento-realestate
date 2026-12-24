import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { testMe } from '../../test/me'
import { renderWithMe } from '../../test/render-with-me'
import { testVentoClient } from '../../test/vento-client'
import { TooltipProvider } from '../../ui/tooltip'
import type { PersonalClient } from '../client-context'
import { NameField } from './name-field'

const api = vi.hoisted(() => ({ updateName: vi.fn() }))
// The app's client, with only the save stubbed (`me` refetches go to the real one).
const real = testVentoClient()
const vento = { ...real, client: { account: api } as unknown as PersonalClient }
// A save refetches `me`, which fails in jsdom; keep the app online so no probe marks it offline.
vi.mock('../../lib/connection', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../lib/connection')>()
  return {
    ...real,
    connection: { ...real.connection, isOnline: () => true, reportNetworkFailure: () => {} },
  }
})

function renderName() {
  return renderWithMe(
    <TooltipProvider>
      <NameField name="Grace Umeh" />
    </TooltipProvider>,
    testMe('sales'),
    { vento },
  )
}

// The box selects its text on the next frame; type after that, or the first letter is replaced.
const edit = async () => {
  await userEvent.click(screen.getByRole('button', { name: /Edit your name/ }))
  await new Promise((done) => requestAnimationFrame(() => done(null)))
}

beforeEach(() => vi.clearAllMocks())

describe('your name, edited in place', () => {
  it('saves on Enter', async () => {
    api.updateName.mockResolvedValue({ name: 'Grace Umeh-Obi', notice: 'Name updated' })
    renderName()
    await edit()
    const box = screen.getByLabelText('Your name')
    await userEvent.clear(box)
    await userEvent.type(box, 'Grace Umeh-Obi{Enter}')

    expect(api.updateName).toHaveBeenCalledWith({ name: 'Grace Umeh-Obi' })
    expect(await screen.findByRole('button', { name: /Edit your name/ })).toBeInTheDocument()
  })

  it('cancels on Esc without saving', async () => {
    renderName()
    await edit()
    await userEvent.type(screen.getByLabelText('Your name'), 'xyz{Escape}')

    expect(api.updateName).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /Grace Umeh\. Edit your name/ })).toBeInTheDocument()
  })

  it('keeps what was typed and says what is needed for an empty name', async () => {
    renderName()
    await edit()
    await userEvent.clear(screen.getByLabelText('Your name'))
    await userEvent.keyboard('{Enter}')

    expect(screen.getByRole('alert')).toHaveTextContent('Enter your name')
    expect(api.updateName).not.toHaveBeenCalled()
  })

  it('saves when leaving the field', async () => {
    api.updateName.mockResolvedValue({ name: 'Grace U.', notice: 'Name updated' })
    renderName()
    await edit()
    const box = screen.getByLabelText('Your name')
    await userEvent.clear(box)
    await userEvent.type(box, 'Grace U.')
    await userEvent.tab()

    await waitFor(() => expect(api.updateName).toHaveBeenCalledWith({ name: 'Grace U.' }))
  })
})
