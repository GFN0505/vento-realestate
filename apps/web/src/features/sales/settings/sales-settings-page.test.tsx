import { screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { testMe } from '@/test/me'
import { renderWithMe } from '@/test/render-with-me'
import { salesSettingsQuery } from '../units/units-queries'
import { SalesSettingsPage } from './sales-settings-page'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
// No router here: the page title is the shell's job.
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => undefined }))

holdNetwork()

function renderPage(canEdit: boolean) {
  renderWithMe(<SalesSettingsPage />, testMe('admin'), undefined, (qc) =>
    qc.setQueryData(salesSettingsQuery().queryKey, {
      discountLimitPercent: '5.00',
      holdHours: 72,
      offerDays: 7,
      fxTolerancePercent: '5.00',
      holdLimit: 10,
      version: 0,
      can: { edit: canEdit },
    }),
  )
}

describe('Settings → Sales', () => {
  it('reads only, in plain words, for someone without every company', () => {
    renderPage(false)
    expect(screen.getByLabelText('Discount limit')).toBeDisabled()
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
})
