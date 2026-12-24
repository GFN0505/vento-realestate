import { ORPCError } from '@orpc/client'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ApplicationDetail } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { ApplicantCards } from './applicant-section'
import { DecisionPanel } from './decision-panel'
import { DonePanel } from './done-panel'
import { chidi, waitingApplication } from './review.fixture'
import { useAccept } from './use-accept'

const api = vi.hoisted(() => ({ accept: vi.fn(), scanLink: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { sales: { applications: api } },
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children }: { children: React.ReactNode }) => <a href="/contacts/x">{children}</a>,
}))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const onDone = vi.fn()

function Review({ a }: { a: ApplicationDetail }) {
  const accept = useAccept(a, onDone)
  return (
    <>
      <DecisionPanel a={a} accept={accept} onDecline={vi.fn()} onRefresh={vi.fn()} />
      <ApplicantCards a={a} />
    </>
  )
}

const show = (a: ApplicationDetail, role: 'sales' | 'viewer' = 'sales') =>
  renderWithMe(<Review a={a} />, testMe(role))

const DONE = {
  contactId: 'c',
  name: 'Adaeze Okonkwo',
  kycStatus: 'pending' as const,
  interest: null,
}

describe('the application review', () => {
  it('shows the ID masked, the scan to download, and the joint applicant as information only', () => {
    show(waitingApplication())
    expect(screen.getByText('Passport •••••3921 · expires 3 Mar 2030')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Download ID scan' })).toBeVisible()
    expect(screen.getByText('For information only')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Accept' })).toBeVisible()
  })

  it('keeps the KYC part for people who handle KYC', () => {
    show(waitingApplication({ kyc: null, kycHidden: true }))
    expect(screen.getByText('Ask someone who handles KYC to see the ID.')).toBeVisible()
    expect(screen.queryByText(/•••••/)).toBeNull()
  })

  it('accepts as a new buyer in one press when nothing matches', async () => {
    api.accept.mockResolvedValue(DONE)
    show(waitingApplication())
    await userEvent.click(screen.getByRole('button', { name: 'Accept' }))
    expect(api.accept).toHaveBeenCalledWith({
      id: waitingApplication().id,
      expectedVersion: 2,
      as: { mode: 'new', duplicateOverride: undefined },
    })
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledWith(DONE))
  })

  it('asks why before accepting someone whose phone matches, then sends the reason', async () => {
    api.accept.mockResolvedValue(DONE)
    show(waitingApplication({ matches: [chidi()] }))
    expect(
      screen.getByText('Same person? Use them so their history stays in one place.'),
    ).toBeVisible()
    // The button says what it does from the start; its first press asks why.
    await userEvent.click(screen.getByRole('button', { name: 'Accept anyway' }))
    expect(api.accept).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(screen.getByLabelText('Why?')).toHaveFocus())
    await userEvent.type(screen.getByLabelText('Why?'), 'Same name, different person in Abuja')
    await userEvent.click(screen.getByRole('button', { name: 'Accept anyway' }))
    expect(api.accept).toHaveBeenCalledWith(
      expect.objectContaining({
        as: {
          mode: 'new',
          duplicateOverride: {
            reason: 'Same name, different person in Abuja',
            contactIds: [chidi().id],
          },
        },
      }),
    )
  })

  it('offers only Use and Decline when the ID is already on a buyer’s KYC', async () => {
    api.accept.mockResolvedValue(DONE)
    show(waitingApplication({ matches: [chidi({ matchedOn: ['id'], canCreateAnyway: false })] }))
    expect(
      screen.getByText("This ID is already on Chidi Eze's KYC. The names differ."),
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: /^Accept/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Decline' })).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Use Chidi Eze' }))
    expect(api.accept).toHaveBeenCalledWith(
      expect.objectContaining({ as: { mode: 'existing', contactId: chidi().id } }),
    )
  })

  it('says why the server refused, with Use Chidi Eze for an ID already taken', async () => {
    api.accept.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: "This Passport is already on Chidi Eze's KYC. Use Chidi Eze, or decline.",
        data: { reason: 'id_number_taken', contact: { id: chidi().id, name: 'Chidi Eze' } },
      }),
    )
    show(waitingApplication())
    await userEvent.click(screen.getByRole('button', { name: 'Accept' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Use Chidi Eze, or decline.')
    expect(screen.getByRole('button', { name: 'Use Chidi Eze' })).toBeVisible()
  })

  it('reads only, for someone without Accept or Decline', () => {
    show(
      waitingApplication({
        can: { accept: false, decline: false, resend: false, withdraw: false, scan: false },
      }),
      'viewer',
    )
    expect(
      screen.getByText('Only your sales team can accept or decline applications.'),
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: /Accept|Decline|Download/ })).toBeNull()
  })
})

describe('a buyer abroad in a country with several time zones', () => {
  const american = () =>
    waitingApplication({
      applicant: {
        ...(waitingApplication().applicant as NonNullable<ApplicationDetail['applicant']>),
        country: 'US',
      },
    })

  it('asks for their time zone before Accept, then sends it', async () => {
    api.accept.mockResolvedValue(DONE)
    show(american())
    await userEvent.click(screen.getByRole('button', { name: 'Accept' }))
    expect(api.accept).not.toHaveBeenCalled()
    expect(
      screen.getByText('Choose their time zone', { selector: '[data-slot=field-error]' }),
    ).toBeVisible()
    expect(screen.getByLabelText('Time zone')).toHaveFocus()
    await userEvent.selectOptions(screen.getByLabelText('Time zone'), 'America/Chicago')
    await userEvent.click(screen.getByRole('button', { name: 'Accept' }))
    expect(api.accept).toHaveBeenCalledWith(
      expect.objectContaining({
        as: { mode: 'new', duplicateOverride: undefined, timeZone: 'America/Chicago' },
      }),
    )
  })

  it("shows the field when the server asks for a zone after Use, keeping what's chosen", async () => {
    api.accept.mockRejectedValueOnce(
      new ORPCError('BAD_REQUEST', {
        message: "United States has several time zones. Choose the buyer's.",
        data: { reason: 'time_zone_needed' },
      }),
    )
    show(waitingApplication({ matches: [chidi()], applicant: american().applicant }))
    await userEvent.click(screen.getByRole('button', { name: 'Use Chidi Eze' }))
    expect(
      await screen.findByText("United States has several time zones. Choose the buyer's."),
    ).toBeVisible()
    expect(screen.queryByRole('alert', { name: /time zones/ })).toBeNull()
  })
})

describe('the done panel', () => {
  const panel = (over: Partial<Parameters<typeof DonePanel>[0]> = {}) =>
    renderWithMe(
      <DonePanel
        contactId="c"
        name="Adaeze Okonkwo"
        kycStatus="pending"
        interest={waitingApplication().interest}
        outcome={null}
        canSell
        focus
        onReserve={vi.fn()}
        reserveRef={{ current: null }}
        {...over}
      />,
      testMe('sales'),
    )

  it('says the buyer exists and offers Reserve A-14 while it can be sold', () => {
    panel()
    expect(
      screen.getByRole('heading', {
        name: 'Adaeze Okonkwo is a buyer. KYC is waiting for verification.',
      }),
    ).toHaveFocus()
    expect(screen.getByRole('link', { name: 'Open buyer' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Reserve A-14' })).toBeVisible()
    expect(screen.getByRole('link', { name: 'Start subscription' })).toBeVisible()
  })

  it('offers only Open buyer once the unit is gone', () => {
    const gone = waitingApplication().interest
    panel({ interest: gone && { ...gone, sellable: false } })
    expect(screen.queryByRole('button', { name: 'Reserve A-14' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Start subscription' })).toBeNull()
  })
})
