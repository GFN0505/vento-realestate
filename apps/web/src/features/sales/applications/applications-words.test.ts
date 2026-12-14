import type { ApplicationRow } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  applicantText,
  applicationsLine,
  canSendAgain,
  canWithdraw,
  shareText,
  statusBadge,
  statusDetail,
} from './applications-words'

const row = (over: Partial<ApplicationRow>): ApplicationRow => ({
  id: 'a',
  number: 'APP-0031',
  status: 'sent',
  applicantName: 'Adaeze Okonkwo',
  project: { id: 'p', name: 'Victoria Gardens Phase 2' },
  entityId: 'e',
  interest: null,
  sentAt: '2026-12-14T09:00:00.000Z',
  sentByName: 'Grace Umeh',
  expiresAt: '2026-12-28T09:00:00.000Z',
  submittedAt: null,
  decidedAt: null,
  withdrawnReason: null,
  replacedBy: null,
  erasedAt: null,
  erasedReason: null,
  ...over,
})

describe('application words', () => {
  it('colour each status as DESIGN-NOTES says, always with its word', () => {
    expect(statusBadge('submitted')).toEqual({ tone: 'amber', label: 'To review' })
    expect(statusBadge('accepted').tone).toBe('emerald')
    expect(statusBadge('declined').tone).toBe('rose')
    expect(statusBadge('expired').tone).toBe('slate')
  })

  it('say when a link ends, what replaced it and when details were erased', () => {
    expect(statusDetail(row({}))).toBe('Expires 28 Dec 2026')
    expect(
      statusDetail(row({ status: 'withdrawn', replacedBy: { id: 'b', number: 'APP-0032' } })),
    ).toBe('Replaced by APP-0032')
    const erased = row({ status: 'declined', erasedAt: '2027-03-09T10:00:00.000Z' })
    expect(statusDetail(erased)).toBe('Details erased 9 Mar 2027')
    expect(applicantText(erased)).toBeNull()
  })

  it('count what waits for review in the line under the title', () => {
    expect(applicationsLine(12, 2)).toBe('12 applications · 2 to review')
    expect(applicationsLine(1, 0)).toBe('1 application')
  })

  it('offer Send again on open or run-out links, and Withdraw only on open ones', () => {
    expect([canSendAgain(row({})), canWithdraw(row({}))]).toEqual([true, true])
    expect([
      canSendAgain(row({ status: 'expired' })),
      canWithdraw(row({ status: 'expired' })),
    ]).toEqual([true, false])
    expect(canSendAgain(row({ status: 'submitted' }))).toBe(false)
  })

  it('offer Send again on a link a person withdrew, never a locked, replaced or erased one', () => {
    const withdrawn = (over: Partial<ApplicationRow>) =>
      canSendAgain(row({ status: 'withdrawn', withdrawnReason: 'person', ...over }))
    expect(withdrawn({})).toBe(true)
    expect(withdrawn({ withdrawnReason: 'locked' })).toBe(false)
    expect(
      withdrawn({ withdrawnReason: 'replaced', replacedBy: { id: 'b', number: 'APP-0032' } }),
    ).toBe(false)
    expect(withdrawn({ erasedAt: '2027-03-09T00:00:00.000Z' })).toBe(false)
    expect(
      canSendAgain(row({ status: 'expired', replacedBy: { id: 'b', number: 'APP-0032' } })),
    ).toBe(false)
  })

  it('shares the link from the company, by first name, with when it ends', () => {
    expect(
      shareText({
        name: 'Zainab Bello',
        project: 'Parkview Residences',
        company: 'Parkview Homes Ltd',
        expiresAt: '2026-12-28T09:00:00.000Z',
      }),
    ).toBe(
      'Parkview Homes Ltd: Hello Zainab, here is your application form for Parkview Residences. It works once and expires on 28 Dec.',
    )
    expect(
      shareText({
        name: null,
        project: 'Parkview Residences',
        company: null,
        expiresAt: '2026-12-28T09:00:00.000Z',
      }),
    ).toMatch(/^Hello, here is your application form/)
  })
})
