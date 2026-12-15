import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { kycFixture } from '../buyers/buyers.fixture'
import { KycCard } from './kyc-card'

const actions = () => ({ onEdit: vi.fn(), onVerify: vi.fn(), onFlag: vi.fn(), onView: vi.fn() })

describe('KycCard', () => {
  it('shows the masked ID, the scan and every action the server allows', async () => {
    const a = actions()
    render(<KycCard kyc={kycFixture()} company={false} {...a} opening={null} />)
    expect(screen.getByText('Pending verification')).toBeVisible()
    expect(screen.getByText('Passport •••••4921 · expires 3 Mar 2030')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Download id scan' }))
    expect(a.onView).toHaveBeenCalledWith(kycFixture().idScan?.fileId)
    await userEvent.click(screen.getByRole('button', { name: 'Verify KYC' }))
    expect(a.onVerify).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Flag' })).toBeEnabled()
  })

  it("shows a refused Verify as the server's reason only, with no button", () => {
    const refusal = 'You entered these details, so someone else verifies them.'
    render(
      <KycCard
        kyc={kycFixture({
          can: { save: true, verify: false, flag: true, openFiles: true },
          refusals: { verify: refusal },
        })}
        company={false}
        {...actions()}
        onVerify={null}
        opening={null}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Verify KYC' })).toBeNull()
    expect(screen.getByText(refusal)).toBeVisible()
  })

  it('offers nothing to someone who can only see KYC, and no Download without Compliance edit', () => {
    render(
      <KycCard
        kyc={kycFixture()}
        company={false}
        onEdit={null}
        onVerify={null}
        onFlag={null}
        onView={null}
        opening={null}
      />,
    )
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('says who verified, and why the maker did when nobody else could', () => {
    const at = '2026-11-12T10:00:00.000Z'
    render(
      <KycCard
        kyc={kycFixture({
          status: 'verified',
          decision: {
            outcome: 'verified',
            by: { name: 'Grace Umeh' },
            at,
            note: null,
            noOtherVerifier: true,
          },
        })}
        company={false}
        {...actions()}
        opening={null}
      />,
    )
    expect(screen.getByText('Verified by Grace Umeh, 12 Nov 2026')).toBeVisible()
    expect(
      screen.getByText('No one else could verify, so the person who entered the details did.'),
    ).toBeVisible()
  })

  it('shows a partial save, what is still needed and Edit KYC', () => {
    render(
      <KycCard
        kyc={kycFixture({
          status: 'not_collected',
          idType: null,
          idMasked: null,
          idExpiresOn: null,
          idScan: null,
          address: null,
          occupation: null,
          sourceOfFunds: 'business',
          pep: false,
          missing: ['ID type', 'ID number'],
        })}
        company={false}
        {...actions()}
        opening={null}
      />,
    )
    expect(screen.queryByText('No KYC details yet. Add them before the buyer signs.')).toBeNull()
    expect(screen.getByText('Business')).toBeVisible()
    expect(screen.getByText('Still needed: ID type, ID number')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Edit KYC' })).toBeVisible()
  })

  it('invites the first KYC when nothing is collected', async () => {
    const a = actions()
    render(
      <KycCard
        kyc={kycFixture({
          status: 'not_collected',
          idType: null,
          idMasked: null,
          idScan: null,
          occupation: null,
          idExpiresOn: null,
          savedAt: null,
        })}
        company={false}
        {...a}
        opening={null}
      />,
    )
    expect(screen.getByText('No KYC details yet. Add them before the buyer signs.')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Add KYC' }))
    expect(a.onEdit).toHaveBeenCalled()
  })
})
