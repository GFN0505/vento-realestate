import { describe, expect, it } from 'vitest'
import { draftFor } from './import-draft'
import { backFrom, nextOff } from './step-rules'

const draft = draftFor({
  fileName: 'qs.csv',
  fileBytes: 10,
  fileSha256: 'a'.repeat(64),
  sheets: [
    {
      name: '',
      rows: [
        ['Description', 'Unit', 'Qty', 'Rate'],
        ['Cement', 'bag', '2', '9'],
      ],
    },
  ],
})
const base = { draft, sending: false, staged: true, needsFix: 0 }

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
})
