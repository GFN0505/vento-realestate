import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SubscriptionDetail } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { DocumentsCard } from './documents-card'
import { allocatedFixture, subscriptionFixture } from './subscription.fixture'

holdNetwork()

const idle = () => ({
  busy: null,
  download: vi.fn(async () => {}),
  share: vi.fn(async () => {}),
  email: vi.fn(async () => {}),
})

function card(s: SubscriptionDetail, terms: (() => void) | null = null) {
  const allocation = idle()
  const onReissue = vi.fn()
  const onAllocate = vi.fn()
  renderWithMe(
    <DocumentsCard
      s={s}
      offerActions={idle()}
      allocationActions={allocation}
      onSetTerms={vi.fn()}
      onSetTermsForAllocation={terms}
      onReissue={onReissue}
      onAllocate={onAllocate}
      onUploadContract={vi.fn()}
    />,
    testMe('sales'),
  )
  return {
    allocation,
    onReissue,
    onAllocate,
    region: screen.getByRole('region', { name: 'Documents' }),
  }
}

describe('the Documents card', () => {
  it('says the allocation letter is ready to issue, above the letter of offer, with its button', async () => {
    const user = userEvent.setup()
    const { region, onAllocate } = card(subscriptionFixture())
    expect(within(region).getByText('Allocation letter')).toBeVisible()
    expect(within(region).getByText('Ready to issue')).toBeVisible()
    expect(within(region).getByText('Letter of offer LO-0142 v1')).toBeVisible()
    await user.click(within(region).getByRole('button', { name: 'Issue allocation letter' }))
    expect(onAllocate).toHaveBeenCalled()
  })

  it('gives the reason when not ready, and Set letter terms for placeholder terms', async () => {
    const user = userEvent.setup()
    const setTerms = vi.fn()
    const reasonText =
      "Set Victoria Gardens Phase 2's letter terms first. Allocation letters go to buyers."
    card(
      subscriptionFixture({
        allocation: { state: 'not_ready', reason: 'terms_placeholder', reasonText },
        can: { allocate: false },
      }),
      setTerms,
    )
    expect(screen.getByText('Not yet')).toBeVisible()
    expect(screen.getByText(reasonText)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Set letter terms' }))
    expect(setTerms).toHaveBeenCalled()
  })

  it('says held AML cash is not counted beside a low %', () => {
    card(
      subscriptionFixture({
        money: { held: '6000000.00', clearedPercentPaid: 30 },
        allocation: {
          state: 'not_ready',
          reason: 'below_threshold',
          reasonText: '30% paid · allocation from 50%',
        },
        can: { allocate: false },
      }),
    )
    expect(screen.getByText('30% paid · allocation from 50%')).toBeVisible()
    expect(
      screen.getByText("₦6,000,000.00 is held for AML review and isn't counted."),
    ).toBeVisible()
  })

  it('lists AL-0031 with Download PDF, Email again and Reissue letter once allocated', async () => {
    const user = userEvent.setup()
    const { allocation, onReissue } = card(allocatedFixture())
    expect(screen.getByText('Allocation letter AL-0031 v1')).toBeVisible()
    expect(screen.getByText(/Issued 15 Dec 2026 by Grace Umeh/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Download PDF, AL-0031 v1' }))
    expect(allocation.download).toHaveBeenCalledWith(1)
    const emails = screen.getAllByRole('button', { name: 'Email again' })
    expect(emails).toHaveLength(2)
    await user.click(emails[0] as HTMLElement)
    expect(allocation.email).toHaveBeenCalledWith(1, 'Adaeze Okonkwo')
    await user.click(screen.getByRole('button', { name: 'Reissue letter' }))
    expect(onReissue).toHaveBeenCalled()
  })

  it('says an allocation from the sales register has no letter', () => {
    card(
      allocatedFixture({
        allocationLetters: [],
        allocation: { source: 'import', letterId: null, allocatedOn: '2025-03-12' },
        can: { reissueAllocation: false, shareAllocationLetter: false },
      }),
    )
    expect(
      screen.getByText('Allocated on 12 Mar 2025 · recorded from your sales register · no letter'),
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: /AL-/ })).toBeNull()
  })

  it('marks a void letter and offers only its download', () => {
    const s = allocatedFixture({ can: { reissueAllocation: false, emailAllocationLetter: false } })
    const [al] = s.allocationLetters
    if (!al) throw new Error('the fixture has its letter')
    card({ ...s, allocationLetters: [{ ...al, status: 'void' }] })
    expect(screen.getByText('Void')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Download PDF, AL-0031 v1' })).toBeEnabled()
    expect(screen.getAllByRole('button', { name: 'Email again' })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Reissue letter' })).toBeNull()
  })

  it("gives Reissue's reason in the server's words when it can't be reissued", () => {
    const why =
      "This allocation letter has 20 versions, the most it can have, so it can't be reissued again."
    card(
      allocatedFixture({
        allocation: { reissueReasonText: why },
        can: { reissueAllocation: false },
      }),
    )
    expect(screen.getByText(why)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Reissue letter' })).toBeNull()
  })

  it('shows nothing about allocation on an offer', () => {
    card(subscriptionFixture({ status: 'offered', allocation: { state: 'not_applicable' } }))
    expect(screen.queryByText('Allocation letter')).toBeNull()
  })
})
