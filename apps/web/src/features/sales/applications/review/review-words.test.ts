import { describe, expect, it } from 'vitest'
import { chidi, waitingApplication } from './review.fixture'
import {
  doneLine,
  erasedLine,
  matchLine,
  newBuyerAllowed,
  noNewBuyerLine,
  outcomeLine,
  sentLine,
} from './review-words'

describe('the review words', () => {
  it('name whose phone, email or ID it is, and never someone the viewer cannot open', () => {
    expect(matchLine(chidi())).toBe('This phone number belongs to Chidi Eze (buyer since 12 Oct).')
    expect(matchLine(chidi({ matchedOn: ['id'], canCreateAnyway: false }))).toBe(
      "This ID is already on Chidi Eze's KYC.",
    )
    expect(matchLine(chidi({ matchedOn: ['phone', 'id'] }))).toBe(
      "This ID is already on Chidi Eze's KYC. Their phone number matches too.",
    )
    expect(matchLine(chidi({ canOpen: false, name: null, id: null }))).toBe(
      'This phone number belongs to another contact.',
    )
    expect(matchLine(chidi({ matchedOn: ['id'], canOpen: false, name: null }))).toBe(
      'This ID is already on another buyer’s KYC.',
    )
  })

  it('allow a new buyer only when no match is an ID or RC number', () => {
    expect(newBuyerAllowed([chidi()])).toBe(true)
    const id = chidi({ matchedOn: ['id'], canCreateAnyway: false })
    expect(newBuyerAllowed([chidi(), id])).toBe(false)
    expect(noNewBuyerLine([id])).toBe('An ID can only belong to one buyer, so use them or decline.')
    expect(noNewBuyerLine([chidi({ matchedOn: ['rc_number'], canCreateAnyway: false })])).toBe(
      'RC numbers are unique, so use the company that has it.',
    )
  })

  it('say how it was decided, ended or replaced', () => {
    const declined = waitingApplication({
      status: 'declined',
      decision: {
        at: '2026-12-10T10:00:00.000Z',
        byName: 'Grace Umeh',
        reason: 'not_a_fit',
        note: null,
      },
    })
    expect(outcomeLine(declined)).toBe('Declined by Grace Umeh on 10 Dec 2026 · Not a fit')
    const replaced = waitingApplication({
      status: 'withdrawn',
      withdrawn: { at: '2026-12-03T10:00:00.000Z', byName: 'Grace Umeh', reason: 'replaced' },
      replacedBy: { id: 'b', number: 'APP-0032' },
    })
    expect(outcomeLine(replaced)).toBe('Replaced by APP-0032 on 3 Dec 2026')
    expect(sentLine(waitingApplication({ status: 'sent' }))).toBe(
      'Sent by Grace Umeh on 2 Dec 2026 · expires 16 Dec 2026',
    )
  })

  it('say a submission nobody reviewed in time was erased, with what to do', () => {
    const late = waitingApplication({
      erasedAt: '2027-03-09T02:00:00.000Z',
      erasedReason: 'not_reviewed',
    })
    expect(erasedLine(late)).toBe(
      'Nobody reviewed this application within 90 days, so its details were erased. Send them a new form.',
    )
    const stopped = waitingApplication({
      status: 'declined',
      erasedAt: '2026-12-10T10:00:00.000Z',
      erasedReason: 'asked_to_stop',
    })
    expect(erasedLine(stopped)).toBe('Details erased 10 Dec 2026 · Asked us to stop')
  })

  it('say the buyer exists and where their KYC stands', () => {
    expect(doneLine('Adaeze Okonkwo', 'pending')).toBe(
      'Adaeze Okonkwo is a buyer. KYC is waiting for verification.',
    )
    expect(doneLine('Adaeze Okonkwo', null)).toBe('Adaeze Okonkwo is a buyer.')
  })
})
