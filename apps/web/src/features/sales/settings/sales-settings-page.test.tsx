import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { salesSettingsQuery } from '../units/units-queries'
import { SalesSettingsPage } from './sales-settings-page'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
// No router here: the page title is the shell's job.
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => undefined }))
vi.mock('@/lib/use-unsaved-guard', () => ({
  useUnsavedGuard: () => ({ asking: false, discard: vi.fn(), keepEditing: vi.fn() }),
  useSaveShortcut: () => undefined,
}))

holdNetwork()

function renderPage(canEdit: boolean) {
  renderWithMe(<SalesSettingsPage />, testMe('admin'), undefined, (qc) =>
    qc.setQueryData(salesSettingsQuery().queryKey, {
      discountLimitPercent: '5.00',
      holdHours: 72,
      offerDays: 7,
      fxTolerancePercent: '5.00',
      holdLimit: 10,
      defaultFinishState: 'semi_finished',
      allocationThresholdPercent: 50,
      version: 0,
      can: { edit: canEdit },
    }),
  )
}

describe('Settings → Sales', () => {
  it('reads only, in plain words, for someone without every company', () => {
    renderPage(false)
    expect(screen.getByLabelText('Discount limit')).toHaveAttribute('readonly')
    expect(screen.getByLabelText('Discount limit')).toHaveValue('5')
    expect(screen.getByText('Discounts up to this need no approval.')).toBeVisible()
    expect(
      screen.getByText('Only owners and admins with every company can change this.'),
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  })

  it('offers Save, waiting for a change, to someone who can change it', () => {
    renderPage(true)
    expect(screen.getByLabelText('Discount limit')).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('shows the FX tolerance, the hold, the hold limit and the offer days with their units', () => {
    renderPage(true)
    expect(screen.getByLabelText('FX rate tolerance')).toHaveValue('5')
    expect(screen.getByLabelText('Reservation hold')).toHaveValue('72')
    expect(screen.getByLabelText('Holds per agent')).toHaveValue('10')
    expect(screen.getByLabelText('Offer stands for')).toHaveValue('7')
    expect(screen.getByLabelText('Default finish')).toHaveValue('semi_finished')
    // What 72 hours means, inside the field: nothing moves as it changes.
    expect(screen.getByText(/hours · 3 days/)).toBeVisible()
    expect(screen.getByRole('heading', { name: 'What needs approval' })).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Holds and offers' })).toBeVisible()
  })

  it('shows the allocation threshold in %, and refuses one outside 1 to 100 beside it', async () => {
    const user = userEvent.setup()
    renderPage(true)
    const threshold = screen.getByLabelText('Allocation threshold')
    expect(threshold).toHaveValue('50')
    expect(screen.getByRole('heading', { name: 'Allocation' })).toBeVisible()
    expect(screen.getByText(/once a buyer has paid this much of the total/)).toBeVisible()
    await user.clear(threshold)
    await user.type(threshold, '120')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Enter a whole number from 1 to 100')).toBeVisible()
    expect(threshold).toHaveValue('120')
    // The form moves focus after the error renders, so wait for it as for the text.
    await waitFor(() => expect(threshold).toHaveFocus())
  })

  it('reads the allocation threshold only, for someone without every company', () => {
    renderPage(false)
    expect(screen.getByLabelText('Allocation threshold')).toHaveAttribute('readonly')
  })

  it('says what is wrong next to the field and keeps what was typed', async () => {
    const user = userEvent.setup()
    renderPage(true)
    const limit = screen.getByLabelText('Holds per agent')
    await user.clear(limit)
    await user.type(limit, '0')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Enter 1 or more')).toBeVisible()
    expect(limit).toHaveValue('0')
    expect(limit).toHaveAttribute('aria-invalid', 'true')
  })
})
