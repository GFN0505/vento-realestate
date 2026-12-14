import type { UnitRow } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  blankSend,
  known,
  parseSend,
  rememberSend,
  sendDirty,
  sendInput,
  startProject,
} from './send-values'
import { interestOptions } from './use-send-options'

const P1 = '0193a0b2-7c4d-7e8f-9a0b-1c2d3e4f5a61'
const P2 = '0193a0b2-7c4d-7e8f-9a0b-1c2d3e4f5a62'
const U1 = '0193a0b2-7c4d-7e8f-9a0b-1c2d3e4f5a63'

describe('the project the sheet starts on', () => {
  const options = [{ id: P1 }, { id: P2 }]
  it('is the one the page named, else the one remembered, else the only one', () => {
    expect(startProject(options, P2, P1)).toBe(P2)
    expect(startProject(options, undefined, P1)).toBe(P1)
    expect(startProject([{ id: P1 }], undefined, undefined)).toBe(P1)
  })
  it('is left for the person to choose when there are several and nothing to go on', () => {
    expect(startProject(options, undefined, 'gone')).toBe('')
  })
})

describe('the Send sheet values', () => {
  it("start with the page's unit only on that unit's project", () => {
    expect(blankSend({ projectId: P1, unit: U1 }, P1).interest).toBe(`unit:${U1}`)
    expect(blankSend({ projectId: P1, unit: U1 }, P2).interest).toBe('')
  })

  it('send the phone in E.164 and leave blanks out', () => {
    const v = { ...blankSend({}, P1), name: ' Adaeze Okonkwo ', phoneNational: '0803 123 4567' }
    expect(sendInput(v)).toEqual({
      projectId: P1,
      prospect: { name: 'Adaeze Okonkwo', phone: '+2348031234567' },
    })
    expect(sendInput(blankSend({}, P1))).toEqual({ projectId: P1 })
  })

  it('say what is wrong, field by field', () => {
    expect(parseSend(blankSend({}, ''))).toEqual({
      ok: false,
      problems: { projectId: 'Choose a project' },
    })
    const bad = parseSend({ ...blankSend({}, P1), name: 'A', phoneNational: '12' })
    expect(bad.ok).toBe(false)
    if (!bad.ok) {
      expect(bad.problems.name).toBe('Enter at least 2 letters')
      expect(bad.problems.phone).toBe('Check the phone number. Type it like 803 123 4567.')
    }
  })

  it('count only typed words as something to lose', () => {
    expect(sendDirty(blankSend({ unit: U1 }, P1))).toBe(false)
    expect(sendDirty({ ...blankSend({}, P1), name: 'Ada' })).toBe(true)
  })

  it('drop a unit or plan that is no longer offered once the choices load', () => {
    const v = { ...blankSend({}, P1), interest: `unit:${U1}`, planId: P2 }
    expect(known(v, null, null)).toEqual(v)
    expect(known(v, { types: [], units: [] }, [])).toMatchObject({ interest: '', planId: '' })
  })
})

const unit = (over: Partial<UnitRow>): UnitRow => ({
  id: U1,
  number: 'A-14',
  project: { id: P1, name: 'Victoria Gardens Phase 2' },
  area: null,
  type: { id: P2, name: '3-bed terrace' },
  sizeSqm: '180.00',
  status: 'available',
  listPrice: '85000000.00',
  blocked: false,
  archivedAt: null,
  ...over,
})

describe('the Interested in choices', () => {
  it('offer what the price sheet would: priced, available and not blocked', () => {
    const options = interestOptions([
      unit({}),
      unit({ id: 'b', number: 'A-15', listPrice: null }),
      unit({ id: 'c', number: 'A-16', blocked: true }),
      unit({ id: 'd', number: 'A-17' }),
    ])
    expect(options.types).toEqual([{ value: `type:${P2}`, label: '3-bed terrace · 2 available' }])
    expect(options.units.map((u) => u.label)).toEqual([
      'A-14 · 3-bed terrace',
      'A-17 · 3-bed terrace',
    ])
  })
})

describe('what the device remembers', () => {
  it('keeps only the project and the phone country, never their name or number', () => {
    rememberSend('org', {
      ...blankSend({}, P1),
      name: 'Adaeze Okonkwo',
      phoneNational: '803 123 4567',
      phoneCountry: 'GB',
    })
    expect(JSON.parse(localStorage.getItem('vento:applications:send:org') ?? '{}')).toEqual({
      projectId: P1,
      phoneCountry: 'GB',
    })
  })
})
