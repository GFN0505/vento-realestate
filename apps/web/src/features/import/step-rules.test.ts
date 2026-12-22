import { describe, expect, it } from 'vitest'
import { draftFor } from './import-draft'
import { testFields as fields, testFile } from './import-fields.fixture'
import { backFrom, nextOff } from './step-rules'

const draft = draftFor(
  fields,
  testFile([
    ['Description', 'Qty'],
    ['Cement', '2'],
  ]),
)
const base = { fields, draft, sending: false, staged: true, needsFix: 0 }

describe('the import steps', () => {
  it('go back to Map only while the file is here', () => {
    expect(backFrom('preview', draft)).toEqual({ step: 'map' })
    expect(backFrom('preview', null)).toEqual({ step: undefined })
    expect(backFrom('import', null)).toEqual({ step: 'preview' })
  })

  it('keep Next off while sending, without a file, or with rows still to fix', () => {
    expect(nextOff({ ...base, step: 'map' })).toBe(false)
    expect(nextOff({ ...base, step: 'map', sending: true })).toBe(true)
    expect(nextOff({ ...base, step: 'upload', draft: null })).toBe(true)
    expect(nextOff({ ...base, step: 'preview', needsFix: 2 })).toBe(true)
    expect(nextOff({ ...base, step: 'preview', staged: false })).toBe(true)
    expect(nextOff({ ...base, step: 'preview' })).toBe(false)
  })

  it("keep Next off on Map until the kind's mapping rule is met", () => {
    expect(nextOff({ ...base, step: 'map', draft: { ...draft, mapping: {} } })).toBe(true)
  })

  it("keep Next off on Upload past the kind's row limit", () => {
    const rows = [['Description'], ['a'], ['b'], ['c'], ['d']]
    expect(nextOff({ ...base, step: 'upload', draft: draftFor(fields, testFile(rows)) })).toBe(true)
  })
})
