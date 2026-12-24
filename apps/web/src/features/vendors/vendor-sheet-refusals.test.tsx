import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MAX_VENDOR_TRADES, TIN_FOR_PERSON_MESSAGE } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { vendorFixture } from './vendor.fixture'
import { VendorSheet } from './vendor-sheet'

const api = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), get: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
const online = vi.hoisted(() => ({ value: true }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@vento/ui/lib/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vento/ui/lib/connection')>()),
  useOnline: () => online.value,
  connection: { isOnline: () => online.value },
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
  useRouter: () => ({ navigate: vi.fn() }),
  Link: ({ children, params }: { children: ReactNode; params: { vendorId: string } }) => (
    <a href={`/vendors/${params.vendorId}`}>{children}</a>
  ),
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: { vendors: api } },
}))

holdNetwork()
beforeEach(() => {
  vi.clearAllMocks()
  online.value = true
})

function renderSheet(vendor: ReturnType<typeof vendorFixture> | null = null) {
  const onClose = vi.fn()
  const view = renderWithMe(
    <VendorSheet open vendor={vendor} onClose={onClose} />,
    testMe('project_manager'),
  )
  return { onClose, ...view }
}

const save = () => userEvent.click(screen.getByRole('button', { name: 'Save vendor' }))
const refused = (code: 'CONFLICT' | 'BAD_REQUEST', reason: string, message: string, data = {}) =>
  new ORPCError(code, { message, data: { reason, ...data }, defined: true })

async function fillValidNew() {
  await userEvent.type(screen.getByLabelText('Name'), 'Ota Blocks Ltd')
  await userEvent.click(screen.getByRole('button', { name: 'Cement and blocks' }))
}

describe('the vendor sheet', () => {
  it('says to choose a role when none is picked, and sends nothing', async () => {
    renderSheet()
    await fillValidNew()
    await userEvent.click(screen.getByRole('button', { name: 'Vendor' }))
    await save()
    expect(await screen.findByText('Choose vendor, contractor or both')).toBeVisible()
    expect(api.create).not.toHaveBeenCalled()
  })

  it('lets one person work as both vendor and contractor', async () => {
    api.create.mockResolvedValue(vendorFixture())
    renderSheet()
    await fillValidNew()
    await userEvent.click(screen.getByRole('button', { name: 'Contractor' }))
    await save()
    await waitFor(() => expect(api.create).toHaveBeenCalled())
    expect(api.create.mock.calls[0]?.[0].roles).toEqual(['vendor', 'contractor'])
  })

  it('stops at five trades by disabling the rest, and frees one when a trade is dropped', async () => {
    renderSheet()
    const chips = ['Cement and blocks', 'Steel', 'Aggregates', 'Roofing', 'Finishing']
    expect(chips).toHaveLength(MAX_VENDOR_TRADES)
    for (const name of chips) await userEvent.click(screen.getByRole('button', { name }))
    expect(screen.getByRole('button', { name: 'Electrical' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Steel' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: 'Steel' }))
    expect(screen.getByRole('button', { name: 'Electrical' })).toBeEnabled()
  })

  it('puts a taken RC number beside its field with Open it', async () => {
    const bua = vendorFixture()
    api.create.mockRejectedValue(
      refused(
        'CONFLICT',
        'rc_number_taken',
        'Another vendor already uses RC 1029384. Open it instead.',
        { vendor: { id: bua.id, name: bua.name } },
      ),
    )
    renderSheet()
    await fillValidNew()
    await userEvent.type(screen.getByLabelText('RC number'), 'RC 1029384')
    await save()
    expect(await screen.findByText('Another vendor already uses RC 1029384.')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open it' })).toHaveAttribute(
      'href',
      `/vendors/${bua.id}`,
    )
    await waitFor(() => expect(screen.getByLabelText('RC number')).toHaveFocus())
  })

  it("puts the server's no-TIN-for-a-person refusal beside the TIN", async () => {
    api.create.mockRejectedValue(
      refused('BAD_REQUEST', 'tin_not_for_people', 'A person has no TIN here.'),
    )
    renderSheet()
    await fillValidNew()
    await save()
    // The sheet itself drops a typed TIN; a server that still refuses is shown, never swallowed.
    expect(await screen.findByText(TIN_FOR_PERSON_MESSAGE)).toBeVisible()
  })

  const stale = () =>
    refused(
      'CONFLICT',
      'stale',
      'Aisha Bello changed this vendor a moment ago. Check the latest, then save again.',
      { changedByName: 'Aisha Bello' },
    )

  it('never resends old edits when someone saved first: Check the latest shows theirs under mine', async () => {
    const bua = vendorFixture()
    api.update.mockRejectedValueOnce(stale())
    // Aisha changed the phone and the payment terms, at version 3.
    api.get.mockResolvedValue(
      vendorFixture({ version: 3, phone: '0809 111 2222', paymentTerms: 'Cash on delivery' }),
    )
    const { onClose } = renderSheet(bua)
    const terms = screen.getByLabelText('Payment terms')
    await userEvent.clear(terms)
    await userEvent.type(terms, '7 days')
    await save()
    expect(await screen.findByText(/Aisha Bello changed this vendor/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Save vendor' })).toBeDisabled()
    expect(api.update).toHaveBeenCalledTimes(1)

    await userEvent.click(screen.getByRole('button', { name: 'Check the latest' }))
    expect(await screen.findByText(/You both changed Payment terms: yours is shown/)).toBeVisible()
    expect(screen.getByLabelText('Phone')).toHaveValue('0809 111 2222')
    expect(terms).toHaveValue('7 days')

    api.update.mockResolvedValue(bua)
    await save()
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.update).toHaveBeenLastCalledWith({
      id: bua.id,
      expectedVersion: 3,
      paymentTerms: '7 days',
    })
  })

  it('says an archived vendor cannot be edited, in the sheet', async () => {
    api.update.mockRejectedValue(
      refused('CONFLICT', 'vendor_archived', 'This vendor is archived. Restore it to change it.'),
    )
    renderSheet(vendorFixture())
    await userEvent.type(screen.getByLabelText('Phone'), '1')
    await save()
    expect(
      await screen.findByText('This vendor is archived. Restore it to change it.'),
    ).toBeVisible()
  })

  it('does not send while offline, and keeps what was typed', async () => {
    online.value = false
    renderSheet()
    await fillValidNew()
    expect(screen.getByRole('button', { name: 'Save vendor' })).toBeDisabled()
    expect(screen.getByLabelText('Name')).toHaveValue('Ota Blocks Ltd')
    expect(api.create).not.toHaveBeenCalled()
  })

  it('disables Save vendor while saving, so a double click sends once', async () => {
    let resolve: (v: unknown) => void = () => {}
    api.create.mockReturnValue(new Promise((r) => (resolve = r)))
    renderSheet()
    await fillValidNew()
    await save()
    expect(screen.getByRole('button', { name: 'Save vendor' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Save vendor' }))
    expect(api.create).toHaveBeenCalledTimes(1)
    resolve(vendorFixture())
  })

  it('asks before throwing away typed changes when Cancel is pressed', async () => {
    const { onClose } = renderSheet()
    await userEvent.type(screen.getByLabelText('Name'), 'Ota')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('alertdialog', { name: 'Discard your changes?' })).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(onClose).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('closes without asking when nothing was typed', async () => {
    const { onClose } = renderSheet()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
  })
})
