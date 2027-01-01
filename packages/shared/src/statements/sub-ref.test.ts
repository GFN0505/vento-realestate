import { describe, expect, it } from 'vitest'
import { paymentReference } from '../payments/payment-reference'
import { subNumberOf, subReferenceOf } from './sub-ref'

describe('subNumberOf', () => {
  it('reads SUB-0142, SUB0142, SUB 0142 and SUB/0142', () => {
    for (const n of ['TRF SUB-0142', 'SUB0142 ADA', 'pay sub 0142', 'NIP/SUB/0142/X']) {
      expect(subNumberOf(n)).toBe(142)
    }
  })

  it('names none when two different sales are named', () => {
    expect(subNumberOf('SUB-0142 AND SUB-0143')).toBeNull()
  })

  it('names one sale named twice', () => {
    expect(subNumberOf('SUB-0142 / SUB0142')).toBe(142)
  })

  it('ignores a word that only contains the letters', () => {
    expect(subNumberOf('SUBSCRIPTION 0142')).toBeNull()
    expect(subNumberOf('MSUB 12')).toBeNull()
    expect(subNumberOf('NO REFERENCE')).toBeNull()
  })
})

describe('subReferenceOf: the check letter', () => {
  it('reads a right letter touching the digits as the sale', () => {
    for (const n of ['NIP/SUB0142G/ADA', 'trf sub0142g', 'SUB-0142G DEPOSIT']) {
      expect(subReferenceOf(n)).toEqual({ number: 142, letter: 'right' })
    }
  })

  it('marks a wrong letter, and a neighbour swap that lands on another sale', () => {
    expect(subReferenceOf('SUB0142X')).toEqual({ number: 142, letter: 'wrong' })
    expect(subReferenceOf('TRF SUB0124G')).toEqual({ number: 124, letter: 'wrong' })
  })

  it('does not take the first letter of a following word (SUB0142 GARBA)', () => {
    expect(subReferenceOf('SUB0142 GARBA')).toEqual({ number: 142, letter: 'none' })
    expect(subReferenceOf('SUB0142GARBA')).toEqual({ number: 142, letter: 'none' })
  })

  it('keeps a bare sale number as before', () => {
    expect(subReferenceOf('TRF SUB-0142')).toEqual({ number: 142, letter: 'none' })
  })

  it('lets a wrong letter win when the sale is named twice', () => {
    expect(subReferenceOf('SUB0142G SUB0142X')).toEqual({ number: 142, letter: 'wrong' })
    expect(subReferenceOf('SUB-0142 SUB0142G')).toEqual({ number: 142, letter: 'right' })
  })
})

describe('subReferenceOf: narrations banks really send', () => {
  it('reads three to six digit sales, whatever the case or separator', () => {
    for (const n of [7, 142, 999, 12_345, 123_456]) {
      const ref = paymentReference(n)
      for (const s of [ref, ref.toLowerCase(), `NIP/${ref}.`, `(${ref})`, `TRF:${ref},ADA`]) {
        expect(subReferenceOf(s), s).toEqual({ number: n, letter: 'right' })
      }
    }
    expect(subReferenceOf('SUB-142G')).toEqual({ number: 142, letter: 'right' })
  })

  it('names none when two references name two sales, right or wrong', () => {
    expect(subReferenceOf('SUB0142G SUB0143M')).toBeNull()
    expect(subReferenceOf('SUB0142G SUB0124G')).toBeNull()
  })

  it('lets a wrong letter win whichever comes first', () => {
    expect(subReferenceOf('SUB0142X SUB0142G')).toEqual({ number: 142, letter: 'wrong' })
    expect(subReferenceOf('SUB0142X SUB-0142')).toEqual({ number: 142, letter: 'wrong' })
  })

  it('takes punctuation or digits after the letter as the end of the reference', () => {
    expect(subReferenceOf('SUB0142X/ADA')).toEqual({ number: 142, letter: 'wrong' })
    expect(subReferenceOf('SUB0142X2027')).toEqual({ number: 142, letter: 'wrong' })
    // Review item 1: a lone letter after one separator is the check letter.
    expect(subReferenceOf('SUB0142-G')).toEqual({ number: 142, letter: 'right' })
  })

  // Decision 0096: with letters run on after it, there is no check letter to read, so even a
  // mistyped sale number reads as that bare number.
  it('cannot check a letter a bank has run into the next word', () => {
    expect(subReferenceOf('SUB0124GADAEZE')).toEqual({ number: 124, letter: 'none' })
  })
})

describe('subReferenceOf: a check letter after one separator (review item 1)', () => {
  it('reads a lone letter after a space, hyphen, slash or dot', () => {
    for (const n of ['SUB0124 G', 'SUB-0124-G', 'SUB0124.G', 'NIP/SUB0124/G/ADA', 'SUB0124 G.']) {
      expect(subReferenceOf(n), n).toEqual({ number: 124, letter: 'wrong' })
    }
    expect(subReferenceOf('TRF SUB0142 G')).toEqual({ number: 142, letter: 'right' })
  })

  it('never takes the first letter of a word, spaced or run together', () => {
    expect(subReferenceOf('SUB0142 GARBA')).toEqual({ number: 142, letter: 'none' })
    expect(subReferenceOf('SUB0142-GARBA')).toEqual({ number: 142, letter: 'none' })
    expect(subReferenceOf('SUB0124GADAEZE')).toEqual({ number: 124, letter: 'none' })
  })

  it('takes only one separator', () => {
    expect(subReferenceOf('SUB0124  G')).toEqual({ number: 124, letter: 'none' })
  })
})
