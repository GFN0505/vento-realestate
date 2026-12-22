import { describe, expect, it } from 'vitest'
import { parseCsv } from './csv'
import { templateCsv } from './template-csv'

describe('the template', () => {
  it('quotes only what needs it, opens a formula as text, and reads back as written', () => {
    const text = templateCsv([
      ['Description', 'Specification'],
      ['Cement', 'Dangote 42.5R, 50 kg'],
      ['=1+1', 'said "fine"'],
    ])
    expect(text).toBe(
      'Description,Specification\r\nCement,"Dangote 42.5R, 50 kg"\r\n\'=1+1,"said ""fine"""\r\n',
    )
    expect(parseCsv(text)[2]).toEqual(["'=1+1", 'said "fine"'])
  })
})
