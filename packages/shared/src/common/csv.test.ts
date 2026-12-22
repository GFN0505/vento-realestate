import { describe, expect, it } from 'vitest'
import { csvCell, csvCellMinimal, formulaSafe } from './csv'

describe('CSV cells', () => {
  it('opens a formula-looking cell as text', () => {
    expect(formulaSafe('=1+1')).toBe("'=1+1")
    expect(formulaSafe('+234 803')).toBe("'+234 803")
    expect(formulaSafe('Cement')).toBe('Cement')
    expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"')
  })

  it('quotes a template cell only when it must', () => {
    expect(csvCellMinimal('Cement')).toBe('Cement')
    expect(csvCellMinimal('Dangote 42.5R, 50 kg')).toBe('"Dangote 42.5R, 50 kg"')
    expect(csvCellMinimal('two\nlines')).toBe('"two\nlines"')
    expect(csvCellMinimal('=1+1')).toBe("'=1+1")
  })
})
