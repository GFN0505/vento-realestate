import { describe, expect, it } from 'vitest'
import { validateImportSearch } from './import-search'

const JOB = '0193a000-0000-7000-8000-000000000001'

describe('the Import BoQ address', () => {
  it('keeps the step, the job, the errors filter and the page', () => {
    expect(validateImportSearch({ step: 'preview', job: JOB, errors: 1, page: '2' })).toEqual({
      step: 'preview',
      job: JOB,
      errors: true,
      page: 2,
    })
  })

  it('makes Upload the bare address and drops what it does not know', () => {
    expect(validateImportSearch({ step: 'upload', job: 'x', errors: 'yes' })).toEqual({})
    expect(validateImportSearch({ step: 'done' })).toEqual({})
  })

  it('keeps the request an approver reads a waiting import from', () => {
    expect(validateImportSearch({ review: JOB, job: JOB, page: '2' })).toEqual({
      review: JOB,
      job: JOB,
      page: 2,
    })
    expect(validateImportSearch({ review: 'not-an-id' })).toEqual({})
  })
})
