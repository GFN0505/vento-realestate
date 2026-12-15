import { describe, expect, it } from 'vitest'
import { leavesImport, validateRegisterSearch } from './register-search'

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

describe('what leaves an import part-way', () => {
  const at = (search: Record<string, unknown>, pathname = '/sales/import') => ({ pathname, search })

  it('asks on another page, project or company', () => {
    expect(leavesImport(at({ project: 'a' }), at({ project: 'a' }, '/sales/units'))).toBe(true)
    expect(leavesImport(at({ project: 'a' }), at({ project: 'b' }))).toBe(true)
    expect(leavesImport(at({ entity: 'x' }), at({ entity: 'y' }))).toBe(true)
  })

  it('lets the steps, pages and history move freely', () => {
    expect(
      leavesImport(
        at({ project: 'a', step: 'map' }),
        at({ project: 'a', step: 'preview', page: 2 }),
      ),
    ).toBe(false)
  })
})
