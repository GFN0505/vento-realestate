import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TIN_FOR_PERSON_MESSAGE } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { vendorFixture } from './vendor.fixture'
import { VendorSheet } from './vendor-sheet'

const api = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
// No router here: nothing navigates, so the leave guard never has anything to hold.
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
})

function renderSheet(vendor = null as ReturnType<typeof vendorFixture> | null) {
  const onClose = vi.fn()
  renderWithMe(<VendorSheet open vendor={vendor} onClose={onClose} />, testMe('project_manager'))
  return { onClose }
}

const save = () => userEvent.click(screen.getByRole('button', { name: 'Save vendor' }))

describe('Add vendor', () => {
  it('asks for a name and a trade, with the cursor on the name', async () => {
    renderSheet()
    await save()
    expect(await screen.findByText('Enter a name of at least 2 characters')).toBeVisible()
    expect(screen.getByText('Choose at least one trade')).toBeVisible()
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus())
    expect(api.create).not.toHaveBeenCalled()
  })

  it('takes no TIN for a person, says why, and keeps the typed one if they switch back', async () => {
    renderSheet()
    await userEvent.type(screen.getByLabelText('TIN'), '20417765-0001')
    await userEvent.click(screen.getByRole('radio', { name: 'Person' }))
    expect(screen.getByLabelText('TIN')).toBeDisabled()
    expect(screen.getByLabelText('TIN')).toHaveValue('')
    expect(screen.getByText(TIN_FOR_PERSON_MESSAGE)).toBeVisible()
    await userEvent.click(screen.getByRole('radio', { name: 'Company' }))
    expect(screen.getByLabelText('TIN')).toHaveValue('20417765-0001')
  })

  it('sends a person with a blank TIN even when one was typed for a company', async () => {
    api.create.mockResolvedValue(vendorFixture({ name: 'Tunde Bakare', kind: 'individual' }))
    renderSheet()
    await userEvent.type(screen.getByLabelText('Name'), 'Tunde Bakare')
    await userEvent.type(screen.getByLabelText('TIN'), '20417765-0001')
    await userEvent.click(screen.getByRole('radio', { name: 'Person' }))
    await userEvent.click(screen.getByRole('button', { name: 'Plumbing' }))
    await save()
    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'individual', tin: '' }),
      ),
    )
  })

  it('adds a company and closes', async () => {
    api.create.mockResolvedValue(vendorFixture({ name: 'Lekki Building Supplies' }))
    const { onClose } = renderSheet()
    await userEvent.type(screen.getByLabelText('Name'), 'Lekki Building Supplies')
    await userEvent.click(screen.getByRole('button', { name: 'Aggregates' }))
    await userEvent.click(screen.getByRole('switch'))
    await save()
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.create).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'company',
        name: 'Lekki Building Supplies',
        roles: ['vendor'],
        trades: ['aggregates'],
        vatRegistered: true,
      }),
    )
    expect(toasts.success).toHaveBeenCalledWith('Lekki Building Supplies added', expect.anything())
  })

  it('says a name is taken beside it, with Open it, and keeps what was typed', async () => {
    const bua = vendorFixture()
    api.create.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: "There's already a vendor called BUA Distributors Ltd. Open it instead.",
        data: { reason: 'name_taken', vendor: { id: bua.id, name: bua.name } },
        defined: true,
      }),
    )
    renderSheet()
    await userEvent.type(screen.getByLabelText('Name'), 'bua distributors ltd')
    await userEvent.click(screen.getByRole('button', { name: 'Cement and blocks' }))
    await save()
    expect(
      await screen.findByText("There's already a vendor called BUA Distributors Ltd."),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open it' })).toHaveAttribute(
      'href',
      `/vendors/${bua.id}`,
    )
    expect(screen.getByLabelText('Name')).toHaveValue('bua distributors ltd')
  })
})

describe('Edit vendor', () => {
  it('sends only what changed, with the version it opened', async () => {
    const bua = vendorFixture()
    api.update.mockResolvedValue(bua)
    const { onClose } = renderSheet(bua)
    const terms = screen.getByLabelText('Payment terms')
    await userEvent.clear(terms)
    await userEvent.type(terms, '14 days after delivery')
    await save()
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.update).toHaveBeenCalledWith({
      id: bua.id,
      expectedVersion: 2,
      paymentTerms: '14 days after delivery',
    })
    expect(toasts.success).toHaveBeenCalledWith('Vendor saved')
  })
})
