import { describe, expect, it } from 'vitest'
import { sendLabel, sentToast } from './reminder-words'

const tunde = { subscriptionId: '01900000-0000-7000-8000-000000000098', buyerName: 'Tunde Bakare' }
const ada = { subscriptionId: '01900000-0000-7000-8000-000000000044', buyerName: 'Ada Obi' }
const out = (patch: Partial<Parameters<typeof sentToast>[0]> = {}) => ({
  sent: 0,
  failed: 0,
  unknown: 0,
  skipped: [],
  ...patch,
})

describe('Send reminder’s words', () => {
  it('names the buttons by how many go', () => {
    expect(sendLabel(1)).toBe('Send 1 reminder')
    expect(sendLabel(2)).toBe('Send 2 reminders')
    expect(sendLabel(2, true)).toBe('Send 2 reminders (after 8am)')
    expect(sendLabel(0)).toBe('Send reminders')
  })

  it('names the buyer when one reminder went', () => {
    expect(sentToast(out({ sent: 1 }), [tunde])).toEqual({
      ok: true,
      text: 'Reminder sent to Tunde Bakare',
    })
  })

  it('counts the buyers when several went, one with no answer back counted as sent', () => {
    expect(sentToast(out({ sent: 1, unknown: 1 }), [tunde, ada]).text).toBe(
      'Reminder sent to 2 buyers',
    )
  })

  it('says what was skipped and why, in plain words', () => {
    const skipped = [{ subscriptionId: ada.subscriptionId, reason: 'no_email' as const }]
    expect(sentToast(out({ sent: 1, skipped }), [tunde]).text).toBe(
      'Sent to 1. 1 skipped: no email on file.',
    )
    const paused = [{ subscriptionId: ada.subscriptionId, reason: 'paused_by_finance' as const }]
    expect(sentToast(out({ skipped: paused }), []).text).toBe(
      'No reminders sent. 1 skipped: paused by finance.',
    )
    const failedToday = [{ subscriptionId: ada.subscriptionId, reason: 'failed_today' as const }]
    expect(sentToast(out({ skipped: failedToday }), []).text).toBe(
      'No reminders sent. 1 skipped: today’s reminder couldn’t be sent.',
    )
  })

  it('says a mix of reasons by count, and failures plainly', () => {
    const skipped = [
      { subscriptionId: ada.subscriptionId, reason: 'no_email' as const },
      { subscriptionId: tunde.subscriptionId, reason: 'reminded_today' as const },
    ]
    expect(sentToast(out({ skipped, failed: 1 }), []).text).toBe(
      'No reminders sent. 2 skipped. 1 couldn’t be sent. Try again later.',
    )
    expect(sentToast(out({ skipped, failed: 1 }), []).ok).toBe(false)
  })
})
