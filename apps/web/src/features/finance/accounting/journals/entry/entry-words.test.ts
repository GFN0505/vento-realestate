import { describe, expect, it } from 'vitest'
import { entry, line, OTHER_ID, row } from '../journals.fixture'
import { lineDetails, referenceOf, reversalSentences, sourceLine, splitRefs } from './entry-words'

const JE230 = { id: OTHER_ID, number: 'JE-0230' }

describe('Entry words', () => {
  it('words a mirror both ways, with the other entry’s date', () => {
    const original = entry({ reversedBy: { ...JE230, on: '2027-01-09' } })
    expect(reversalSentences(original).map((s) => s.text)).toEqual([
      'Reversed by JE-0230 on 9 Jan 2027',
    ])
    const mirror = entry({ reverses: { id: row().id, number: 'JE-0214', on: '2026-12-12' } })
    expect(reversalSentences(mirror)[0]?.text).toBe('Reverses JE-0214 of 12 Dec 2026')
  })

  it('names the opening entry for a reversal with nothing to mirror', () => {
    const e = entry({
      covered: {
        label: 'receipt RCT-0007',
        on: '2026-11-28',
        openingEntry: { id: OTHER_ID, number: 'JE-0001' },
      },
    })
    const [s] = reversalSentences(e)
    expect(s?.text).toBe(
      'Reverses receipt RCT-0007 of 28 Nov 2026, which is in the opening balances (JE-0001). Posted as a new entry because there is no entry to mirror.',
    )
    expect(s && splitRefs(s)[1]).toEqual({ id: OTHER_ID, number: 'JE-0001' })
  })

  it('explains an original and its reversal posted together in the catch-up', () => {
    const original = entry({
      source: { ...row().source, label: 'Receipt RCT-0057' },
      postedWithReversal: { id: OTHER_ID, number: 'JE-0102' },
    })
    expect(reversalSentences(original)[0]?.text).toBe(
      'Posted together with its reversal JE-0102: RCT-0057 was reversed before the catch-up reached it.',
    )
    const goods = entry({
      source: { ...row().source, type: 'grn', label: 'Goods received GRN-0003' },
      postedEarlyFor: { id: OTHER_ID, number: 'JE-0101' },
    })
    expect(reversalSentences(goods)[0]?.text).toBe(
      'Its goods received posted just before it as JE-0101, out of date order.',
    )
  })

  it('has nothing to say about an ordinary entry', () => {
    expect(reversalSentences(entry())).toEqual([])
  })

  it('cuts a sentence at each JE it names', () => {
    expect(splitRefs({ text: 'Reversed by JE-0230 on 9 Jan 2027', refs: [JE230] })).toEqual([
      'Reversed by ',
      JE230,
      ' on 9 Jan 2027',
    ])
  })

  it('reads a reference out of a label, and says a removed source plainly', () => {
    expect(referenceOf('Reversal of receipt RCT-0057')).toBe('RCT-0057')
    expect(sourceLine('Record removed')).toBe('Record removed')
    expect(sourceLine('Receipt RCT-0031')).toBe('From receipt RCT-0031')
  })

  it('lists a line’s details, and says when its sale was removed', () => {
    const l = line({
      project: { id: OTHER_ID, name: 'Victoria Gardens Phase 2' },
      phase: 'Superstructure',
      sale: { id: OTHER_ID, ref: 'SUB-0142', buyer: 'Adaeze Okonkwo', removed: false },
      contact: { id: OTHER_ID, name: 'Adaeze Okonkwo' },
      bankAccount: null,
      memo: 'Deposit',
    })
    expect(lineDetails(l)).toEqual([
      'Victoria Gardens Phase 2 · Superstructure',
      'SUB-0142 · Adaeze Okonkwo',
      'Deposit',
    ])
    const removed = line({
      sale: { id: OTHER_ID, ref: null, buyer: null, removed: true },
      bankAccount: null,
    })
    expect(lineDetails(removed)).toEqual(['Sale removed by import undo'])
  })
})
