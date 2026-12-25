import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href="/">{children}</a>,
}))
vi.mock('./use-sign-in', () => ({ signInWithPassword: vi.fn() }))
vi.mock('../../lib/passkey-support', () => ({
  browserSupportsPasskeys: () => true,
  supportsPasskeyAutofill: async () => false,
}))

const { PasswordStep } = await import('./password-step')
const { signInWithPassword } = await import('./use-sign-in')

describe('the sign-in form', () => {
  it('offers saved passkeys in the email suggestions and a passkey button', () => {
    render(<PasswordStep onResult={() => {}} onPasskeySignedIn={() => {}} />)

    expect(screen.getByLabelText('Work email')).toHaveAttribute('autocomplete', 'username webauthn')
    expect(screen.getByRole('button', { name: 'Sign in with a passkey' })).toBeInTheDocument()
  })

  it('links the admin address when a staff account signs in at the customer door', async () => {
    vi.mocked(signInWithPassword).mockResolvedValue({
      status: 'error',
      failure: {
        kind: 'wrong-door',
        message: '',
        until: null,
        lockedBy: 'passwords',
        door: { account: 'staff', signInAt: 'https://admin.example.ng/sign-in' },
      },
    })
    const user = userEvent.setup()
    render(<PasswordStep onResult={() => {}} onPasskeySignedIn={() => {}} />)

    await user.type(screen.getByLabelText('Work email'), 'ada@vento.ng')
    await user.type(screen.getByLabelText('Password', { exact: true }), 'Right-password-1')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      'This is a Vento Real Estate staff account. Sign in on the staff sign-in.',
    )
    expect(screen.getByRole('link', { name: 'Go to staff sign-in' })).toHaveAttribute(
      'href',
      'https://admin.example.ng/sign-in?email=ada%40vento.ng',
    )
  })

  it("shows the guard's wrong-door state until the next try, with no host it can't know", () => {
    render(
      <PasswordStep
        onResult={() => {}}
        onPasskeySignedIn={() => {}}
        initialDoor={{ account: 'customer', signInAt: null }}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      'This is a Vento Real Estate customer account. Sign in on the customer sign-in.',
    )
    expect(screen.queryByRole('link', { name: 'Go to customer sign-in' })).toBeNull()
  })

  it('hides the footnote while the wrong-door alert shows', () => {
    render(
      <PasswordStep
        onResult={() => {}}
        onPasskeySignedIn={() => {}}
        footnote={<p>Create an account</p>}
        initialDoor={{ account: 'staff', signInAt: 'https://admin.example.ng/sign-in' }}
      />,
    )

    expect(screen.queryByText('Create an account')).toBeNull()
    expect(screen.getByRole('link', { name: 'Go to staff sign-in' })).toBeVisible()
  })
})
