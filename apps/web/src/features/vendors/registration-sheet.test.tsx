import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { RegistrationSheet } from './registration-sheet'
import { registrationFixture, vendorFixture } from './vendor.fixture'

const FILE_ID = '0193a000-0000-7000-8000-000000000a77'
const api = vi.hoisted(() => ({ addRegistration: vi.fn(), get: vi.fn() }))
const reset = vi.hoisted(() => vi.fn())
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
const upload = vi.hoisted(() => ({
  state: { done: [] as { fileId: string }[], pendingCount: 0, failedCount: 0 },
}))

vi.mock('sonner', () => ({ toast: toasts }))
// The upload itself is covered by file-drop and the upload tests: here a finished file is a flag.
vi.mock('@/lib/upload/use-file-upload', () => ({
  useFileUpload: () => ({
    purpose: 'vendor_certificate',
    items: upload.state.done.map((d, i) => ({ key: `k${i}`, ...d })),
    add: vi.fn(),
    retry: vi.fn(),
    remove: vi.fn(),
    reset,
    allSettled: true,
    ...upload.state,
  }),
}))
vi.mock('@/components/file-drop', () => ({
  FileDrop: ({ disabled }: { disabled?: boolean }) => (
    <div>{disabled ? 'Uploads are off' : 'Certificate drop zone'}</div>
  ),
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: { vendors: api } },
}))

holdNetwork()
beforeEach(() => {
  vi.clearAllMocks()
  upload.state = { done: [], pendingCount: 0, failedCount: 0 }
})

function renderSheet(renewId?: string, vendor = vendorFixture()) {
  const onClose = vi.fn()
  renderWithMe(
    <RegistrationSheet open vendor={vendor} renewId={renewId} onClose={onClose} />,
    testMe('project_manager'),
  )
  return { onClose }
}

const save = () => userEvent.click(screen.getByRole('button', { name: 'Save registration' }))
async function fillValid() {
  await userEvent.click(screen.getByRole('radio', { name: 'COREN' }))
  await userEvent.type(screen.getByLabelText('Registration number'), 'R.30577')
  await userEvent.type(screen.getByLabelText('Expires on'), '2027-12-31')
}

describe('the registration sheet', () => {
  it('asks for the body, number, expiry and certificate, and sends nothing', async () => {
    renderSheet()
    await save()
    expect(await screen.findByText('Choose a body')).toBeVisible()
    expect(screen.getByText('Enter the registration number')).toBeVisible()
    expect(screen.getByText('Enter the expiry date on the certificate')).toBeVisible()
    expect(screen.getByText('Add the certificate, a PDF or a photo')).toBeVisible()
    expect(api.addRegistration).not.toHaveBeenCalled()
  })

  it('asks for the name of an Other body before anything is sent', async () => {
    upload.state.done = [{ fileId: FILE_ID }]
    renderSheet()
    await userEvent.click(screen.getByRole('radio', { name: 'Other' }))
    await userEvent.type(screen.getByLabelText('Registration number'), 'N-221')
    await userEvent.type(screen.getByLabelText('Expires on'), '2027-12-31')
    await save()
    expect(await screen.findByText('Name the body, e.g. NIOB')).toBeVisible()
    expect(api.addRegistration).not.toHaveBeenCalled()
  })

  it('adds a registration with its certificate, naming an Other body in the toast', async () => {
    upload.state.done = [{ fileId: FILE_ID }]
    api.addRegistration.mockResolvedValue(vendorFixture())
    const { onClose } = renderSheet()
    await userEvent.click(screen.getByRole('radio', { name: 'Other' }))
    await userEvent.type(screen.getByLabelText('Name of the body'), 'NIOB')
    await userEvent.type(screen.getByLabelText('Registration number'), 'N-221')
    await userEvent.type(screen.getByLabelText('Expires on'), '2027-12-31')
    await save()
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.addRegistration).toHaveBeenCalledWith({
      vendorId: vendorFixture().id,
      body: 'other',
      bodyOther: 'NIOB',
      number: 'N-221',
      expiresOn: '2027-12-31',
      certificateFileId: FILE_ID,
    })
    expect(toasts.success).toHaveBeenCalledWith('NIOB registration added')
  })

  const unavailable = () =>
    new ORPCError('BAD_REQUEST', {
      message: 'This file is no longer available. Upload it again.',
      data: { reason: 'file_unavailable' },
      defined: true,
    })

  it('puts an unavailable certificate on its field, drops the upload and keeps the form', async () => {
    upload.state.done = [{ fileId: FILE_ID }]
    api.addRegistration.mockRejectedValue(unavailable())
    api.get.mockResolvedValue(vendorFixture())
    const { onClose } = renderSheet()
    await fillValid()
    await save()
    expect(
      await screen.findByText('This file is no longer available. Upload it again.'),
    ).toBeVisible()
    expect(reset).toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Registration number')).toHaveValue('R.30577')
  })

  it('treats the save as done when the registration already holds this certificate', async () => {
    upload.state.done = [{ fileId: FILE_ID }]
    api.addRegistration.mockRejectedValue(unavailable())
    api.get.mockResolvedValue(
      vendorFixture({ registrations: [registrationFixture({ certificateFileId: FILE_ID })] }),
    )
    const { onClose } = renderSheet()
    await fillValid()
    await save()
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(toasts.success).toHaveBeenCalledWith('COREN registration added')
  })

  it("shows the server's body_other_needed on Body when Other isn't picked", async () => {
    upload.state.done = [{ fileId: FILE_ID }]
    api.addRegistration.mockRejectedValue(
      new ORPCError('BAD_REQUEST', {
        message: 'Name the body, e.g. NIOB.',
        data: { reason: 'body_other_needed' },
        defined: true,
      }),
    )
    renderSheet()
    await fillValid()
    await save()
    expect(await screen.findByText('Name the body, e.g. NIOB.')).toBeVisible()
  })

  it('starts a renewal on the body it renews, with the renewal copy', () => {
    const old = registrationFixture({ body: 'corbon', state: 'expired' })
    renderSheet(old.id, vendorFixture({ registrations: [old] }))
    expect(screen.getByRole('radio', { name: 'CORBON' })).toBeChecked()
    expect(
      screen.getByText('Add the renewed certificate. The old one stays in the history.'),
    ).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Add renewed certificate' })).toBeVisible()
  })

  it('accepts an expiry in the past and says it is already expired', async () => {
    renderSheet()
    await userEvent.type(screen.getByLabelText('Expires on'), '2020-01-31')
    expect(screen.getByText(/Already expired/)).toBeVisible()
  })

  it('holds Save registration while a certificate is still uploading', () => {
    upload.state = { done: [], pendingCount: 1, failedCount: 0 }
    renderSheet()
    expect(screen.getByRole('button', { name: /Waiting for/ })).toBeDisabled()
  })

  it('holds Save registration when a certificate failed to upload', () => {
    upload.state = { done: [], pendingCount: 0, failedCount: 1 }
    renderSheet()
    expect(screen.getByRole('button', { name: 'Save registration' })).toBeDisabled()
  })
})
