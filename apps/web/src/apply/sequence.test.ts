import { describe, expect, it } from 'vitest'
import { fileSize, middleTruncate, stepSequence, wholeMb } from './sequence'

const STEPS = ['about', 'id', 'funds', 'public_office', 'more', 'interest', 'declaration'].map(
  (key, i) => ({ key, index: i }),
)

describe('the steps the script walks', () => {
  it('keeps Work and funds for an individual, and for a company that must say where money comes from', () => {
    expect(stepSequence(STEPS, { company: false, sourceOfFundsRequired: false })).toHaveLength(7)
    expect(stepSequence(STEPS, { company: true, sourceOfFundsRequired: true })).toHaveLength(7)
  })

  it('drops it for a company that needn’t, and the rest renumber', () => {
    const seq = stepSequence(STEPS, { company: true, sourceOfFundsRequired: false })
    expect(seq.map((s) => s.key)).toEqual([
      'about',
      'id',
      'public_office',
      'more',
      'interest',
      'declaration',
    ])
  })
})

describe('file rows', () => {
  it('reads sizes and cuts long names in the middle', () => {
    expect(fileSize(1_234_567)).toBe('1.2 MB')
    expect(fileSize(640_000)).toBe('640 KB')
    expect(middleTruncate('IMG_20261214_093012_HDR_portrait_0042.jpg')).toBe(
      'IMG_20261214_0…rait_0042.jpg',
    )
    expect(middleTruncate('id.jpg')).toBe('id.jpg')
    expect(wholeMb(14 * 1024 * 1024 - 5)).toBe(14)
  })
})
