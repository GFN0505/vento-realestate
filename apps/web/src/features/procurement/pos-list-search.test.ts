import { describe, expect, it } from 'vitest'
import { validatePosListSearch } from './pos-list-search'
import { posPageInput } from './procurement-queries'

const PROJECT = '0193a000-0000-7000-8000-000000000001'
const COMPANY = '0193a000-0000-7000-8000-000000000002'

describe('the Purchase orders address', () => {
  it('keeps the tab’s chips, a search and a page after the first', () => {
    expect(validatePosListSearch({ status: 'waiting', q: ' bua ', page: '2' })).toEqual({
      status: 'waiting',
      q: 'bua',
      page: 2,
    })
  })

  it('ignores a hand-edited chip, an empty search and page 1', () => {
    expect(validatePosListSearch({ status: 'draft', q: '   ', page: '1' })).toEqual({
      status: undefined,
      q: undefined,
      page: undefined,
    })
  })

  it('reads the top bar’s company and project into the request, and only real ids', () => {
    expect(posPageInput({ q: 'PO-7', entity: COMPANY, project: PROJECT })).toEqual({
      projectId: PROJECT,
      entityId: COMPANY,
      status: undefined,
      search: 'PO-7',
      page: 1,
      pageSize: 25,
    })
    expect(posPageInput({ entity: 'nope', project: 'x' })).toMatchObject({
      projectId: undefined,
      entityId: undefined,
    })
  })
})
