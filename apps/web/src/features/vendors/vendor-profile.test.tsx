import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ExpiryBanner } from './expiry-banner'
import { RegistrationCard } from './registration-card'
import { Scorecard } from './scorecard'
import { registrationFixture, vendorFixture } from './vendor.fixture'
import { VendorHeader } from './vendor-header'

const noop = () => {}

function card(vendor = vendorFixture(), canEdit = true) {
  const onView = vi.fn()
  render(
    <RegistrationCard
      vendor={vendor}
      onAdd={canEdit ? noop : null}
      onRemove={canEdit ? noop : null}
      onView={onView}
      onDownload={noop}
      busy={null}
      onIntent={noop}
    />,
  )
  return { onView }
}

describe('the vendor profile', () => {
  it('lets everyone view a certificate, but only members who can change vendors add one', async () => {
    const vendor = vendorFixture({ registrations: [registrationFixture()] })
    const { onView } = card(vendor, false)
    expect(screen.queryByRole('button', { name: 'Add registration' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'View COREN certificate' }))
    expect(onView).toHaveBeenCalledWith(registrationFixture().id)
  })

  it('offers Add registration to members with every company', () => {
    card(vendorFixture(), true)
    expect(screen.getByRole('button', { name: 'Add registration' })).toBeVisible()
    expect(
      screen.getByText(/Add a COREN, CORBON or ARCON registration with its certificate/),
    ).toBeVisible()
  })

  it('keeps renewed and removed registrations under History, with the reason', async () => {
    card(
      vendorFixture({
        registrations: [
          registrationFixture(),
          registrationFixture({
            id: '0193a000-0000-7000-8000-000000000902',
            number: 'R.11111',
            current: false,
            removed: {
              reason: 'Wrong certificate uploaded',
              byName: 'Kunle Ojo',
              at: '2026-11-21T09:00:00.000Z',
            },
          }),
        ],
      }),
    )
    expect(screen.queryByText(/Wrong certificate uploaded/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'History (1)' }))
    expect(
      screen.getByText(/Removed by Kunle Ojo on 21 Nov 2026: Wrong certificate uploaded/),
    ).toBeVisible()
  })

  it('marks a company with no TIN in amber, and a person not at all', () => {
    const { rerender } = render(
      <VendorHeader
        vendor={vendorFixture({ tin: null })}
        onEdit={null}
        onArchive={null}
        onRestore={null}
        busy={null}
        onIntent={noop}
      />,
    )
    expect(screen.getByText('No TIN')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument()
    rerender(
      <VendorHeader
        vendor={vendorFixture({ kind: 'individual', tin: null })}
        onEdit={noop}
        onArchive={null}
        onRestore={null}
        busy={null}
        onIntent={noop}
      />,
    )
    expect(screen.queryByText('No TIN')).not.toBeInTheDocument()
    // Edit is a visible button; ⋯ holds only Archive, so it's absent without it.
    expect(screen.getByRole('button', { name: 'Edit vendor' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument()
  })

  it('shows Restore vendor on an archived vendor for those who may', () => {
    render(
      <VendorHeader
        vendor={vendorFixture({ archivedAt: '2026-11-30T10:00:00.000Z' })}
        onEdit={null}
        onArchive={null}
        onRestore={noop}
        busy={null}
        onIntent={noop}
      />,
    )
    expect(screen.getByText('Archived')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Restore vendor' })).toBeVisible()
  })

  it('warns about an expired registration, with Add renewed certificate only for editors', async () => {
    const registration = registrationFixture({ state: 'expired', expiresOn: '2026-10-01' })
    const vendor = vendorFixture({ name: 'Ikeja Piling Services', registration })
    const onRenew = vi.fn()
    const { rerender } = render(<ExpiryBanner vendor={vendor} onRenew={onRenew} onIntent={noop} />)
    expect(screen.getByText('COREN registration expired on 1 Oct 2026.')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Add renewed certificate' }))
    expect(onRenew).toHaveBeenCalledWith(registration.id)
    rerender(<ExpiryBanner vendor={vendor} onRenew={null} onIntent={noop} />)
    expect(
      screen.queryByRole('button', { name: 'Add renewed certificate' }),
    ).not.toBeInTheDocument()
  })

  it('says there is not enough history under 3 POs, and shows the measures from 3', () => {
    const { rerender } = render(<Scorecard scorecard={vendorFixture().scorecard} />)
    expect(screen.getByText('Not enough history')).toBeVisible()
    rerender(
      <Scorecard
        scorecard={{
          basedOn: 4,
          onTimePercent: '92.0',
          priceVsLibraryPercent: '3.1',
          acceptedPercent: '99.0',
        }}
      />,
    )
    expect(screen.getByText('Based on 4 POs')).toBeVisible()
    expect(screen.getByText('92%')).toBeVisible()
    expect(screen.getByText('+3.1% vs library')).toBeVisible()
    expect(screen.getByText('99%')).toBeVisible()
  })

  it("dates the header badge from the server's state, never this device's clock", () => {
    const registration = registrationFixture({
      state: 'expiring',
      expiresOn: '2026-12-16',
      body: 'corbon',
    })
    render(
      <VendorHeader
        vendor={vendorFixture({ registration })}
        onEdit={null}
        onArchive={null}
        onRestore={null}
        busy={null}
        onIntent={noop}
      />,
    )
    expect(screen.getByText('CORBON expires 16 Dec 2026')).toBeVisible()
  })
})
