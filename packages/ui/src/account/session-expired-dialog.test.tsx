import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { testMe } from '../test/me'
import { renderWithMe } from '../test/render-with-me'
import { sessionExpired } from './session-expired'
import { SessionExpiredDialog } from './session-expired-dialog'

const navigate = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
  useRouterState: () => '/projects',
}))
// The passkey ceremony succeeds at once, for whoever `whoSignedIn` says it was.
vi.mock('./sign-in/use-passkey-sign-in', () => ({
  usePasskeySignIn: ({ onSignedIn }: { onSignedIn: () => void }) => ({
    available: true,
    pending: false,
    message: null,
    note: null,
    start: async () => onSignedIn(),
  }),
}))
vi.mock('./sign-in/who-signed-in', () => ({ whoSignedIn: async () => 'other' }))

afterEach(() => {
  act(() => sessionExpired.close())
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function renderExpired(onSomeoneElse: () => void) {
  act(() => sessionExpired.open())
  renderWithMe(<SessionExpiredDialog onSomeoneElse={onSomeoneElse} />, testMe('sales'))
}

describe('Session expired, when the page passes to someone else', () => {
  it('forgets the last person’s tab before reloading for a passkey that was someone else’s', async () => {
    const order: string[] = []
    vi.stubGlobal('location', { ...window.location, replace: () => order.push('reload') })
    renderExpired(() => order.push('forget'))

    await userEvent.click(await screen.findByRole('button', { name: 'Sign in with a passkey' }))

    await waitFor(() => expect(order).toEqual(['forget', 'reload']))
  })

  it('forgets the last person’s tab on Sign in as someone else', async () => {
    const forget = vi.fn()
    renderExpired(forget)

    await userEvent.click(await screen.findByRole('button', { name: 'Sign in as someone else' }))

    expect(forget).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith({ to: '/sign-in', search: { redirect: '/projects' } })
  })
})
