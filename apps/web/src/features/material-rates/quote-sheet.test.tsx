import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { QuoteSheet } from './quote-sheet'

const CEMENT = { id: '0193a000-0000-7000-8000-000000000501', name: 'Cement 42.5R', unit: 'bag' }
const BUA = { id: '0193a000-0000-7000-8000-000000000801', name: 'BUA Distributors Ltd' }

const api = vi.hoisted(() => ({ add: vi.fn(), options: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: { rates: { add: api.add } } },
}))
vi.mock('./rates-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./rates-queries')>()),
  materialQuery: (id: string) => ({
    queryKey: ['t-material', id],
    queryFn: async () => ({ ...CEMENT, archivedAt: null }),
  }),
}))
vi.mock('@/features/vendors/vendors-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/vendors/vendors-queries')>()),
  vendorOptionsQuery: (search: string) => ({
    queryKey: ['t-vendor-options', search],
    queryFn: () => api.options(search),
  }),
}))

holdNetwork()
beforeEach(() => {
  vi.clearAllMocks()
  api.add.mockResolvedValue({})
  api.options.mockResolvedValue({ items: [BUA], page: 1, pageSize: 6, total: 1 })
})

const withProcurement = () =>
  testMe('project_manager', {
    features: [{ key: 'projects.procurement', earlyAccess: true }],
  } as never)

function renderQuote(me = withProcurement()) {
  renderWithMe(<QuoteSheet open presetId={CEMENT.id} onClose={vi.fn()} />, me)
}

const rate = async () => userEvent.type(await screen.findByLabelText(/^Rate per/), '9700')
const save = () => userEvent.click(screen.getByRole('button', { name: 'Save quote' }))

describe('Add quote, supplier', () => {
  it('picks a vendor from the list when procurement is on, and sends its id', async () => {
    renderQuote()
    await rate()
    await userEvent.type(screen.getByLabelText(/^Supplier/), 'BUA')
    expect(await screen.findByText(/^\d+ vendors? found$/)).toBeVisible()
    await userEvent.click(await screen.findByRole('button', { name: BUA.name }))
    expect(screen.getByText(/· Vendor/)).toBeVisible()
    // The label now names the picked vendor's unlink button.
    expect(screen.getByLabelText(/^Supplier/)).toHaveAccessibleName(`Unlink ${BUA.name}`)
    await save()
    await waitFor(() => expect(api.add).toHaveBeenCalled())
    expect(api.add.mock.calls[0]?.[0]).toMatchObject({
      materialId: CEMENT.id,
      supplierName: BUA.name,
      vendorId: BUA.id,
    })
    expect(toasts.success).toHaveBeenCalledWith('Quote saved · Cement 42.5R ₦9,700')
  })

  it('unlinks a picked vendor and goes back to typing', async () => {
    renderQuote()
    await rate()
    await userEvent.type(screen.getByLabelText(/^Supplier/), 'BUA')
    await userEvent.click(await screen.findByRole('button', { name: BUA.name }))
    await userEvent.click(screen.getByRole('button', { name: `Unlink ${BUA.name}` }))
    expect(screen.getByLabelText(/^Supplier/)).toHaveValue('')
  })

  it('keeps a typed name as it is when no vendor matches, with no vendor id', async () => {
    api.options.mockResolvedValue({ items: [], page: 1, pageSize: 6, total: 0 })
    renderQuote()
    await rate()
    await userEvent.type(screen.getByLabelText(/^Supplier/), 'Roadside Cement')
    expect(await screen.findByText("No vendor called that. It's saved as typed.")).toBeVisible()
    await save()
    await waitFor(() => expect(api.add).toHaveBeenCalled())
    const sent = api.add.mock.calls[0]?.[0]
    expect(sent.supplierName).toBe('Roadside Cement')
    expect('vendorId' in sent).toBe(false)
  })

  it('is a plain text field without procurement, and never asks for vendors', async () => {
    renderQuote(testMe('project_manager'))
    await rate()
    await userEvent.type(screen.getByLabelText(/^Supplier/), 'BUA')
    expect(screen.getByText("Leave blank for a price you've checked yourself.")).toBeVisible()
    expect(screen.queryByText(/Pick a vendor/)).not.toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Vendors found' })).not.toBeInTheDocument()
    expect(api.options).not.toHaveBeenCalled()
    await save()
    await waitFor(() => expect(api.add).toHaveBeenCalled())
    expect(api.add.mock.calls[0]?.[0].supplierName).toBe('BUA')
  })
})
