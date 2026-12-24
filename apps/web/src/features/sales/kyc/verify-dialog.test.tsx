import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { kycFixture } from '../buyers/buyers.fixture'
import { VerifyDialog, verifyNoteRequired } from './verify-dialog'

const api = vi.hoisted(() => ({ verify: vi.fn(), flag: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { sales: { kyc: api } },
}))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

function open(kyc = kycFixture()) {
  const onClose = vi.fn()
  renderWithMe(
    <VerifyDialog open name="Ifeoma Nnaji" company={false} kyc={kyc} onClose={onClose} />,
    testMe('land_legal'),
  )
  return { onClose }
}

describe('verifyNoteRequired', () => {
  it('needs a note to clear a flag or verify a PEP, and not otherwise', () => {
    expect(verifyNoteRequired({ status: 'pending', pep: false })).toBe(false)
    expect(verifyNoteRequired({ status: 'flagged', pep: false })).toBe(true)
    expect(verifyNoteRequired({ status: 'pending', pep: true })).toBe(true)
  })
})

describe('VerifyDialog', () => {
  it('lists what was checked, masked, and verifies with an optional note', async () => {
    api.verify.mockResolvedValue(kycFixture({ status: 'verified' }))
    const { onClose } = open()
    expect(screen.getByText('Passport •••••4921 · expires 3 Mar 2030')).toBeVisible()
    expect(screen.getByLabelText('Note (optional)')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Verify KYC' }))
    expect(api.verify).toHaveBeenCalledWith(
      expect.objectContaining({ expectedVersion: 2, note: '' }),
    )
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('refuses to clear a flag without saying what was checked', async () => {
    open(kycFixture({ status: 'flagged' }))
    await userEvent.click(screen.getByRole('button', { name: 'Verify KYC' }))
    expect(screen.getByText('Say what you checked to clear the flag')).toBeVisible()
    expect(screen.getByLabelText('Note')).toHaveFocus()
    expect(api.verify).not.toHaveBeenCalled()
  })

  it("shows the server's refusal in its own words", async () => {
    api.verify.mockRejectedValue(
      new Error('You entered these details, so someone else verifies them.'),
    )
    open()
    await userEvent.click(screen.getByRole('button', { name: 'Verify KYC' }))
    expect(
      await screen.findByText('You entered these details, so someone else verifies them.'),
    ).toBeVisible()
  })
})
