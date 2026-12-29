import { describe, expect, it } from 'vitest'
import { billSearchOf } from './bill-commands'

describe('Bills in ⌘K', () => {
  it('reads a typed bill number as the server writes it', () => {
    expect(billSearchOf('bill 1')).toBe('BILL-0001')
    expect(billSearchOf('BILL-0012')).toBe('BILL-0012')
    expect(billSearchOf('bill12')).toBe('BILL-0012')
  })

  it('asks for invoice numbers only once they hold a digit', () => {
    expect(billSearchOf('BUA-INV-55821')).toBe('BUA-INV-55821')
    expect(billSearchOf('bua')).toBeNull()
    expect(billSearchOf('5')).toBeNull()
  })
})
