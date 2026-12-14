import { describe, expect, it } from 'vitest'
import { validateRegisterSearch } from './register-search'

const ID = '0193b3a4-6c1e-7d2f-9a8b-123456789abc'

describe('the import page’s address', () => {
  it('keeps the project, job, step and preview filter', () => {
    expect(
      validateRegisterSearch({ project: ID, job: ID, step: 'preview', errors: '1', page: 2 }),
    ).toEqual({ project: ID, job: ID, step: 'preview', errors: true, page: 2, imports: undefined })
  })

  it('drops what it can’t read, and Upload is the bare address', () => {
    expect(
      validateRegisterSearch({ project: 'x', job: 'y', step: 'upload', imports: 'yes' }),
    ).toEqual({
      project: undefined,
      job: undefined,
      step: undefined,
      errors: undefined,
      page: undefined,
      imports: undefined,
    })
  })
})
