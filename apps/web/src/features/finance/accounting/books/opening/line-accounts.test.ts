import { describe, expect, it } from 'vitest'
import { account, HELD, PARKVIEW, VICTORIA, WEMA } from '../../chart/chart.fixture'
import { lineAccount, typeable } from './line-accounts'

describe('the accounts a typed opening line can use', () => {
  it('leaves out control accounts and their children, from the server’s own flags', () => {
    expect(typeable(HELD, VICTORIA)).toBe(false)
    const child = account(20, { code: '2200-01', underControl: true })
    expect(typeable(child, VICTORIA)).toBe(false)
  })

  it('reads the dimensions an account needs from its row, not the template', () => {
    const phase = account(21, { code: '9999', requiredDimensions: ['phase'] })
    expect(typeable(phase, VICTORIA)).toBe(false)
    const project = account(22, { code: '9998', requiredDimensions: ['project'] })
    expect(typeable(project, VICTORIA)).toBe(true)
    expect(lineAccount(project).needsProject).toBe(true)
  })

  it('offers a bank account’s own only in its company', () => {
    expect(typeable(WEMA, VICTORIA)).toBe(true)
    expect(typeable(WEMA, PARKVIEW)).toBe(false)
  })
})
