import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { useVendorActions } from './use-vendor-actions'
import { vendorFixture } from './vendor.fixture'

const api = vi.hoisted(() => ({ archive: vi.fn(), restore: vi.fn(), certificateLink: vi.fn() }))
const toasts = vi.hoisted(() => {
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
  return toast
})
const online = vi.hoisted(() => ({ value: true }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@vento/ui/lib/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vento/ui/lib/connection')>()),
  connection: { isOnline: () => online.value },
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: { vendors: api } },
}))

holdNetwork()

const vendor = vendorFixture()
const REG = '0193a000-0000-7000-8000-000000000901'

function Harness() {
  const a = useVendorActions(vendor)
  return (
    <>
      <button type="button" onClick={() => void a.archive()}>
        archive
      </button>
      <button type="button" onClick={() => void a.restore()}>
        restore
      </button>
      <button type="button" onClick={() => void a.view(REG)}>
        view
      </button>
      <button type="button" onClick={() => void a.download(REG)}>
        download
      </button>
    </>
  )
}

const tab = { opener: {} as unknown, location: { replace: vi.fn() }, close: vi.fn() }
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))
const refusal = (code: 'CONFLICT' | 'NOT_FOUND', reason: string, message: string) =>
  new ORPCError(code, { message, data: { reason }, defined: true })

beforeEach(() => {
  vi.clearAllMocks()
  online.value = true
  tab.opener = {}
  vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
  renderWithMe(<Harness />, testMe('project_manager'))
})

describe('archiving and restoring a vendor', () => {
  it('archives at once and offers Undo, which restores', async () => {
    api.archive.mockResolvedValue(vendorFixture({ archivedAt: '2026-12-01T10:00:00Z' }))
    api.restore.mockResolvedValue(vendor)
    await press('archive')
    await waitFor(() =>
      expect(toasts.success).toHaveBeenCalledWith(
        'BUA Distributors Ltd archived',
        expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }),
      ),
    )
    const [, options] = toasts.success.mock.calls[0] ?? []
    options.action.onClick()
    await waitFor(() => expect(api.restore).toHaveBeenCalledWith({ id: vendor.id }))
    await waitFor(() =>
      expect(toasts.success).toHaveBeenCalledWith('BUA Distributors Ltd restored'),
    )
  })

  it('shows the server words when open POs stop an archive', async () => {
    api.archive.mockRejectedValue(
      refusal(
        'CONFLICT',
        'vendor_has_open_pos',
        'BUA Distributors Ltd has 2 open POs. Close or cancel them before archiving.',
      ),
    )
    await press('archive')
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(
        'BUA Distributors Ltd has 2 open POs. Close or cancel them before archiving.',
      ),
    )
    expect(toasts.success).not.toHaveBeenCalled()
  })

  it('does not call the server offline, and says so', async () => {
    online.value = false
    await press('archive')
    await press('restore')
    expect(api.archive).not.toHaveBeenCalled()
    expect(api.restore).not.toHaveBeenCalled()
    expect(toasts.error).toHaveBeenCalledTimes(2)
  })

  it('shows the server words when a restore finds the name taken', async () => {
    api.restore.mockRejectedValue(
      refusal('CONFLICT', 'name_taken', "There's already a vendor called BUA Distributors Ltd."),
    )
    await press('restore')
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(
        "There's already a vendor called BUA Distributors Ltd.",
      ),
    )
  })
})

describe('opening a certificate', () => {
  it('opens a fresh link in the tab it opened first, cut off from this page', async () => {
    api.certificateLink.mockResolvedValue({ url: 'https://files.test/c.pdf' })
    await press('view')
    await waitFor(() =>
      expect(tab.location.replace).toHaveBeenCalledWith('https://files.test/c.pdf'),
    )
    expect(tab.opener).toBeNull()
    expect(api.certificateLink).toHaveBeenCalledWith({ registrationId: REG, disposition: 'inline' })
  })

  it('asks for an attachment link on download, without opening a tab', async () => {
    api.certificateLink.mockRejectedValue(new Error('stop here'))
    await press('download')
    await waitFor(() => expect(toasts.error).toHaveBeenCalled())
    expect(window.open).not.toHaveBeenCalled()
    expect(api.certificateLink).toHaveBeenCalledWith({
      registrationId: REG,
      disposition: 'attachment',
    })
  })

  it('closes the tab and says it could not open when the file is unavailable', async () => {
    api.certificateLink.mockRejectedValue(
      refusal('NOT_FOUND', 'file_unavailable', 'The file is not available.'),
    )
    await press('view')
    await waitFor(() => expect(tab.close).toHaveBeenCalled())
    expect(toasts.error).toHaveBeenCalledWith("The certificate couldn't open. Try again.")
  })

  it('says to wait when too many links were asked for', async () => {
    api.certificateLink.mockRejectedValue(new ORPCError('TOO_MANY_REQUESTS', { status: 429 }))
    await press('view')
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(
        'Too many files opened just now. Wait a minute and try again.',
      ),
    )
  })

  it('does not ask the server offline, and closes the blank tab', async () => {
    online.value = false
    await press('view')
    expect(api.certificateLink).not.toHaveBeenCalled()
    expect(tab.close).toHaveBeenCalled()
    expect(toasts.error).toHaveBeenCalledWith("You're offline. Connect to open the certificate.")
  })
})
