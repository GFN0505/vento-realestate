import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ContractVersion, SubscriptionDetail } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { ContractRow } from './contract-row'
import { allocatedFixture } from './subscription.fixture'
import { contractVersionsQuery } from './use-contract-actions'

const api = vi.hoisted(() => ({ link: vi.fn(), remove: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@/lib/pdf-share', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/pdf-share')>()),
  followLink: vi.fn(),
}))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { sales: { contracts: api } } }
})

holdNetwork()

const id = (tail: string) => `01900000-0000-7000-8000-${tail.padStart(12, '0')}`

function version(n: number, patch: Partial<ContractVersion> = {}): ContractVersion {
  return {
    id: id(`c${n}`),
    subscriptionId: id('a1'),
    versionNo: n,
    signedOn: '2026-12-10',
    note: null,
    sizeBytes: 120_000,
    uploadedAt: `2026-12-1${n}T10:00:00.000Z`,
    uploadedByName: 'Grace Umeh',
    current: false,
    removed: null,
    ...patch,
  }
}

/** Adaeze's sale with contract v2 current and v1 before it. */
function withContract(can: Partial<SubscriptionDetail['can']> = {}): SubscriptionDetail {
  const v2 = version(2)
  return allocatedFixture({
    contract: { current: v2, versions: 2 },
    contractOnFile: 2,
    can: { uploadContract: true, seeContract: true, removeContract: false, ...can },
  })
}

function row(s: SubscriptionDetail, list?: ContractVersion[]) {
  const onUpload = vi.fn()
  renderWithMe(<ContractRow s={s} onUpload={onUpload} />, testMe('sales'), undefined, (qc) => {
    if (list) qc.setQueryData(contractVersionsQuery(s.id).queryKey, list)
  })
  return { onUpload }
}

beforeEach(() => {
  api.link.mockReset()
  api.remove.mockReset()
  toasts.success.mockReset()
  toasts.error.mockReset()
})

describe('the signed contract on the Documents card', () => {
  it('shows the current version, who uploaded it, Download and Upload new version', async () => {
    const user = userEvent.setup()
    api.link.mockResolvedValue({ url: 'https://files/x', expiresAt: '', fileName: 'x.pdf' })
    const { onUpload } = row(withContract())
    expect(screen.getByText('Contract of sale v2')).toBeVisible()
    expect(
      screen.getByText('Signed 10 Dec 2026 · uploaded 12 Dec 2026 by Grace Umeh'),
    ).toBeVisible()
    expect(screen.getByText('Signed')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Download, contract v2' }))
    expect(api.link).toHaveBeenCalledWith({ id: id('c2') })
    await user.click(screen.getByRole('button', { name: 'Upload new version' }))
    expect(onUpload).toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /^Remove this version/ })).toBeNull()
  })

  it('says plainly when a download fails', async () => {
    const user = userEvent.setup()
    api.link.mockRejectedValue(new Error('network'))
    row(withContract())
    await user.click(screen.getByRole('button', { name: 'Download, contract v2' }))
    expect(toasts.error).toHaveBeenCalledWith(
      "The contract couldn't be downloaded. Try again in a moment.",
      expect.anything(),
    )
  })

  it('opens the earlier versions with their note and their own Download', async () => {
    const user = userEvent.setup()
    row(withContract(), [version(2, { current: true }), version(1, { note: 'Witnessed in Lekki' })])
    const toggle = screen.getByRole('button', { name: 'Earlier versions · 1' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const list = screen.getByRole('list', { name: 'Earlier versions' })
    expect(within(list).getByText('Contract v1')).toBeVisible()
    expect(within(list).getByText('Witnessed in Lekki')).toBeVisible()
    expect(within(list).getByRole('button', { name: 'Download, contract v1' })).toBeEnabled()
  })

  it('shows owners a removed version struck through with who removed it and why', async () => {
    const user = userEvent.setup()
    const removed = {
      at: '2026-12-13T09:00:00.000Z',
      byName: 'Olumide Bankole',
      reason: 'Wrong buyer',
    }
    row(withContract({ removeContract: true, seeRemovedContracts: true }), [
      version(3, { removed }),
      version(2, { current: true }),
      version(1),
    ])
    await user.click(screen.getByRole('button', { name: 'Earlier versions · 2' }))
    expect(screen.getByText('Removed 13 Dec 2026 by Olumide Bankole: Wrong buyer')).toBeVisible()
    expect(screen.getByText('Removed', { exact: true })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Remove this version, contract v3' })).toBeNull()
  })

  it('asks why before removing the current version, and says which becomes current', async () => {
    const user = userEvent.setup()
    api.remove.mockResolvedValue(version(2, { removed: { at: '', byName: '', reason: '' } }))
    row(withContract({ removeContract: true, seeRemovedContracts: true }), [
      version(2, { current: true }),
      version(1),
    ])
    await user.click(screen.getByRole('button', { name: 'Remove this version, contract v2' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Remove contract v2?' })
    expect(dialog).toHaveTextContent(
      'Version 2 is hidden from everyone but owners and admins, and kept in the history. Version 1 becomes the current contract.',
    )
    await user.click(within(dialog).getByRole('button', { name: 'Remove v2' }))
    expect(within(dialog).getByText('Say why, in a few words')).toBeVisible()
    expect(api.remove).not.toHaveBeenCalled()
    await user.type(within(dialog).getByLabelText('Why?'), 'Unsigned draft uploaded')
    await user.click(within(dialog).getByRole('button', { name: 'Remove v2' }))
    expect(api.remove).toHaveBeenCalledWith({ id: id('c2'), reason: 'Unsigned draft uploaded' })
    expect(toasts.success).toHaveBeenCalledWith('Contract v2 removed', expect.anything())
    // The button that opened it may be gone: focus waits on the contract's title.
    await waitFor(() => expect(screen.getByText('Contract of sale v2')).toHaveFocus())
  })

  it('says there is no signed contract yet and offers Upload signed contract', async () => {
    const user = userEvent.setup()
    const { onUpload } = row(allocatedFixture({ contract: { current: null, versions: 0 } }))
    expect(screen.getByText('No signed contract yet.')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Upload signed contract' }))
    expect(onUpload).toHaveBeenCalled()
  })

  it('tells Facility only that a signed contract is on file, with nothing to open', () => {
    row(
      allocatedFixture({
        contract: null,
        contractOnFile: 2,
        can: { seeContract: false, uploadContract: false, removeContract: false },
      }),
    )
    expect(screen.getByText('Signed contract on file')).toBeVisible()
    expect(screen.queryByText('Signed')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows an owner the removed versions when every version is removed', async () => {
    const user = userEvent.setup()
    const removed = {
      at: '2026-12-13T09:00:00.000Z',
      byName: 'Olumide Bankole',
      reason: 'Wrong buyer',
    }
    row(
      allocatedFixture({
        contract: { current: null, versions: 0 },
        contractOnFile: null,
        can: { removeContract: false, seeRemovedContracts: true },
      }),
      [version(1, { removed })],
    )
    expect(screen.getByText('No signed contract yet.')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Removed versions · 1' }))
    expect(screen.getByText('Removed 13 Dec 2026 by Olumide Bankole: Wrong buyer')).toBeVisible()
  })
})
