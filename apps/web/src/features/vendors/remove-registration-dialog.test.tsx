import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { RemoveRegistrationDialog } from './remove-registration-dialog'
import { registrationFixture, vendorFixture } from './vendor.fixture'

const api = vi.hoisted(() => ({ removeRegistration: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: { vendors: api } },
}))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const registration = registrationFixture()
const vendor = vendorFixture({ registrations: [registration] })

function renderDialog(registrationId: string | undefined | 'none' = registration.id) {
  const onClose = vi.fn()
  const view = renderWithMe(
    <RemoveRegistrationDialog
      vendor={vendor}
      registrationId={registrationId === 'none' ? undefined : registrationId}
      onClose={onClose}
    />,
    testMe('project_manager'),
  )
  return { onClose, ...view }
}

const confirm = () => userEvent.click(screen.getByRole('button', { name: 'Remove registration' }))

describe('Remove registration', () => {
  it('names the registration it removes', () => {
    renderDialog()
    expect(screen.getByRole('alertdialog', { name: 'Remove COREN R.48213?' })).toBeVisible()
  })

  it('is closed when no registration is asked about', () => {
    renderDialog('none')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('wants a reason of at least 3 characters, then sends it', async () => {
    api.removeRegistration.mockResolvedValue(vendor)
    const { onClose } = renderDialog()
    await confirm()
    expect(await screen.findByText('Say why, e.g. wrong certificate uploaded')).toBeVisible()
    expect(screen.getByLabelText('Reason')).toHaveFocus()
    await userEvent.type(screen.getByLabelText('Reason'), 'ab')
    await confirm()
    expect(api.removeRegistration).not.toHaveBeenCalled()
    await userEvent.type(screen.getByLabelText('Reason'), 'c')
    await confirm()
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.removeRegistration).toHaveBeenCalledWith({ id: registration.id, reason: 'abc' })
    expect(toasts.success).toHaveBeenCalledWith('COREN registration removed')
  })

  it('treats a reason of only spaces as missing', async () => {
    renderDialog()
    await userEvent.type(screen.getByLabelText('Reason'), '     ')
    await confirm()
    expect(await screen.findByText('Say why, e.g. wrong certificate uploaded')).toBeVisible()
    expect(api.removeRegistration).not.toHaveBeenCalled()
  })

  it('says so when it was already removed elsewhere, and closes', async () => {
    api.removeRegistration.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'This registration was removed already.',
        data: { reason: 'already_removed' },
        defined: true,
      }),
    )
    const { onClose, queryClient } = renderDialog()
    const spy = vi.spyOn(queryClient, 'invalidateQueries')
    await userEvent.type(screen.getByLabelText('Reason'), 'Wrong certificate')
    await confirm()
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(toasts.success).toHaveBeenCalledWith('This registration was removed already')
    expect(spy).toHaveBeenCalled()
  })

  it('closes with Cancel and forgets the reason typed', async () => {
    const { onClose } = renderDialog()
    await userEvent.type(screen.getByLabelText('Reason'), 'Wrong')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
    expect(api.removeRegistration).not.toHaveBeenCalled()
  })
})
