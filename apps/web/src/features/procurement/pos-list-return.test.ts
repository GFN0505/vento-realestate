import { beforeEach, describe, expect, it } from 'vitest'
import { lastPosList, rememberPosList } from './pos-list-return'

describe('going back to the Purchase orders list', () => {
  beforeEach(() => sessionStorage.clear())

  it('returns to the chip, search and page the list was left on', () => {
    rememberPosList({ status: 'open', q: 'bua', page: 2 })
    expect(lastPosList()).toEqual({ status: 'open', q: 'bua', page: 2 })
  })

  it('is the bare list when nothing was kept, or what was kept is unreadable', () => {
    expect(lastPosList()).toEqual({ status: undefined, q: undefined, page: undefined })
    sessionStorage.setItem('vento-po-list', '{not json')
    expect(lastPosList()).toEqual({})
    sessionStorage.setItem('vento-po-list', JSON.stringify({ status: 'nope', page: 'x' }))
    expect(lastPosList()).toEqual({ status: undefined, q: undefined, page: undefined })
  })
})
