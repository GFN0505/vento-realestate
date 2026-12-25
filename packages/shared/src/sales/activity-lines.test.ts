import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_EXTRA_WORDS,
  type ActivityLineEvent,
  activityLine,
  isReplacedRowsTwin,
  isRescheduleEvent,
} from './activity-lines'

const event = (over: Partial<ActivityLineEvent>): ActivityLineEvent => ({
  action: 'sales.call.logged',
  what: 'Logged a call',
  actor: { name: 'Grace Okoro' },
  approval: null,
  ...over,
})

const rescheduleRequest = (action: string, note: string | null = null) =>
  event({ action, what: 'x', approval: { actionKey: 'sales.schedule.reschedule', note } })

describe('activityLine', () => {
  it("keeps the server's words for every other event", () => {
    expect(activityLine(event({}))).toEqual({ title: 'Logged a call', note: null })
    expect(
      activityLine(
        event({
          action: 'approval.rejected',
          what: 'Rejected a request',
          approval: { actionKey: 'sales.subscription.end', note: 'No' },
        }),
      ),
    ).toEqual({ title: 'Rejected a request', note: null })
  })

  it('names the asker on a reschedule request, and the approvers on an applied one', () => {
    expect(activityLine(event({ action: 'sales.schedule.reschedule_requested' }))).toEqual({
      title: 'Reschedule asked by Grace Okoro',
      note: null,
    })
    const what =
      'Payment plan rescheduled · 18 months from 1 Feb 2027 · approved by Olumide Bankole'
    expect(activityLine(event({ action: 'sales.schedule.rescheduled', what }))).toEqual({
      title: what,
      note: null,
      by: 'Olumide Bankole',
    })
  })

  it('words a reschedule request that ended without running, with the expiry note only', () => {
    const note = 'A payment landed after this was asked. Ask again.'
    expect(activityLine(rescheduleRequest('approval.expired', note))).toEqual({
      title: ACTIVITY_EXTRA_WORDS.expired,
      note,
    })
    expect(activityLine(rescheduleRequest('approval.cancelled', 'x'))).toEqual({
      title: ACTIVITY_EXTRA_WORDS.cancelled,
      note: null,
    })
    expect(activityLine(rescheduleRequest('approval.rejected', 'x'))).toEqual({
      title: ACTIVITY_EXTRA_WORDS.rejected,
      note: null,
    })
  })
})

describe('the twin and reschedule rules', () => {
  it('drops only the voided-rows line a reschedule writes', () => {
    const replaced = 'Replaced the unpaid rows with a new schedule'
    expect(isReplacedRowsTwin({ action: 'sales.schedule.voided', what: replaced })).toBe(true)
    expect(
      isReplacedRowsTwin({ action: 'sales.schedule.voided', what: 'Voided the payment schedule' }),
    ).toBe(false)
  })

  it('knows a reschedule event and a request about one', () => {
    expect(isRescheduleEvent(event({ action: 'sales.schedule.rescheduled' }))).toBe(true)
    expect(isRescheduleEvent(rescheduleRequest('approval.expired'))).toBe(true)
    expect(isRescheduleEvent(event({}))).toBe(false)
  })
})
