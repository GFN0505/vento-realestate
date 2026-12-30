import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { VendorTaxDetails } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { VendorTaxSheet } from './vendor-tax-sheet'

const api = vi.hoisted(() => ({ update: vi.fn(), get: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { finance: { vendorTax: api } } }
})

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const VENDOR = '0193a000-0000-7000-8000-000000000802'

function person(patch: Partial<VendorTaxDetails> = {}): VendorTaxDetails {
  return {
    vendorId: VENDOR,
    name: 'Chidi Okeke',
    kind: 'individual',
    resident: true,
    state: 'Lagos',
    smallBusiness: false,
    smallCompanyDeclaredOn: null,
    smallBusinessRule: 'From 1 Jan 2027, no WHT on payments to them while they have a TIN',
    taxId: { form: 'nin', last4: '3921' },
    vatRegistered: false,
    version: 3,
    ...patch,
  }
}

function renderSheet(details: VendorTaxDetails) {
  const onClose = vi.fn()
  renderWithMe(<VendorTaxSheet open details={details} onClose={onClose} />, testMe('finance'))
  return { onClose }
}

describe('Edit tax details', () => {
  it("shows a person's tax ID as its last 4 only", async () => {
    renderSheet(person())
    expect(await screen.findByText('NIN ••••3921')).toBeVisible()
    expect(screen.queryByRole('textbox', { name: 'NIN' })).toBeNull()
  })

  it('counts the digits of a new number without repeating it', async () => {
    renderSheet(person())
    await userEvent.click(await screen.findByRole('button', { name: 'Replace' }))
    const input = screen.getByRole('textbox', { name: 'NIN' })
    expect(input).toHaveAttribute('autocomplete', 'off')
    await userEvent.type(input, '123456789')
    await userEvent.click(screen.getByRole('button', { name: 'Save tax details' }))
    const problem = await screen.findByText('A NIN has 11 digits. This one has 9.')
    expect(problem.textContent).not.toContain('123456789')
    await waitFor(() => expect(input).toHaveFocus())
    expect(api.update).not.toHaveBeenCalled()
  })

  it('sends the new number in the body only, then clears it', async () => {
    api.update.mockResolvedValue(person({ taxId: { form: 'nin', last4: '7788' }, version: 4 }))
    const { onClose } = renderSheet(person())
    await userEvent.click(await screen.findByRole('button', { name: 'Replace' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'NIN' }), '123-4567 7788')
    await userEvent.click(screen.getByRole('button', { name: 'Save tax details' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.update).toHaveBeenCalledWith({
      vendorId: VENDOR,
      version: 3,
      resident: true,
      state: 'Lagos',
      smallBusiness: false,
      smallCompanyDeclaredOn: null,
      taxId: { action: 'set', form: 'nin', number: '12345677788' },
    })
    expect(toasts.success).toHaveBeenCalledWith('Tax details saved')
  })

  it('needs the state a resident person lives in', async () => {
    renderSheet(person({ state: null, taxId: null }))
    expect(await screen.findByText('No tax ID')).toBeVisible()
    // A person is never a declared small company (decision 0083).
    expect(screen.queryByRole('switch', { name: /small company/i })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Save tax details' }))
    expect(await screen.findByText('Pick the state this person lives in.')).toBeVisible()
    expect(api.update).not.toHaveBeenCalled()
  })

  it("leaves a company's TIN to its contact details", async () => {
    renderSheet(
      person({
        kind: 'company',
        name: 'BUA Distributors Ltd',
        taxId: { form: 'company_tin', last4: '0001' },
      }),
    )
    expect(await screen.findByText('TIN ••••0001')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Replace' })).toBeNull()
    expect(screen.getByText(/Anyone who can edit vendors changes it in Edit vendor/)).toBeVisible()
    expect(screen.getByRole('switch', { name: /Based in Nigeria/ })).toBeVisible()
  })

  it('moves focus to what comes next: the number, Keep it, then Replace', async () => {
    renderSheet(person())
    await userEvent.click(await screen.findByRole('button', { name: 'Replace' }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'NIN' })).toHaveFocus())
    await userEvent.click(screen.getByRole('button', { name: 'Keep current' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Replace' })).toHaveFocus())
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Keep it' })).toHaveFocus())
    expect(screen.getByText(/WHT on their bills is doubled/)).toBeVisible()
  })

  it('asks a declared small company for the day it declared, then sends both', async () => {
    const company = person({
      kind: 'company',
      name: 'BUA Distributors Ltd',
      taxId: { form: 'company_tin', last4: '0001' },
    })
    api.update.mockResolvedValue({ ...company, smallBusiness: true, version: 4 })
    const { onClose } = renderSheet(company)
    await userEvent.click(await screen.findByRole('switch', { name: /Declared a small company/ }))
    expect(screen.getByText(/Keep the declaration with the vendor’s certificates/)).toBeVisible()
    const day = screen.getByLabelText('Declared on')
    await waitFor(() => expect(day).toHaveFocus())
    await userEvent.click(screen.getByRole('button', { name: 'Save tax details' }))
    expect(
      await screen.findByText('Add the day they declared themselves a small company.'),
    ).toBeVisible()
    expect(api.update).not.toHaveBeenCalled()
    await userEvent.type(day, '2026-12-03')
    await userEvent.click(screen.getByRole('button', { name: 'Save tax details' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.update).toHaveBeenCalledWith(
      expect.objectContaining({ smallBusiness: true, smallCompanyDeclaredOn: '2026-12-03' }),
    )
  })
})
