import { describe, expect, it } from 'vitest'
import { currentScheduleLines, type ScheduleLine, scheduleLine } from './money-schema'

// The current schedule (Sales slice 8, decision 0053): rows a reschedule replaced drop out; rows
// voided by a lapse or an ending still show, as the schedule the sale ended on.

const line = (n: number, o: Partial<ScheduleLine>): ScheduleLine =>
  scheduleLine.parse({
    id: `0190c0de-0000-7000-8000-00000000000${n}`,
    position: n,
    kind: 'instalment',
    instalmentNumber: n,
    label: `Instalment ${n}`,
    dueOn: '2027-01-14',
    amount: '2479167.00',
    currency: 'NGN',
    paid: '0.00',
    status: 'upcoming',
    part: false,
    voidReason: null,
    ...o,
  })

describe('currentScheduleLines', () => {
  it('drops rows a reschedule replaced and keeps live, part, lapsed and ended rows', () => {
    const lines = [
      line(1, { status: 'paid', paid: '2479167.00' }),
      line(2, { status: 'void', voidReason: 'rescheduled' }),
      line(3, { part: true, amount: '1000000.00', paid: '1000000.00', status: 'paid' }),
      line(4, { status: 'void', voidReason: 'ended' }),
      line(5, { status: 'void', voidReason: 'lapsed' }),
    ]
    expect(currentScheduleLines(lines).map((l) => l.position)).toEqual([1, 3, 4, 5])
  })

  it('reads part and the void reason on every line', () => {
    expect(() => scheduleLine.parse({ ...line(1, {}), voidReason: 'moved' })).toThrow()
    expect(line(1, { part: true }).part).toBe(true)
  })
})
