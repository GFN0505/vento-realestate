import { describe, expect, it } from 'vitest'
import { decodeCsv, parseCsv } from './csv'

describe('the CSV reader', () => {
  it('reads quoted cells with commas, doubled quotes and line breaks', () => {
    expect(
      parseCsv('Item,Description,Rate\n1,"Cement, 42.5R ""BUA""",9800\n2,"Two\nlines",1'),
    ).toEqual([
      ['Item', 'Description', 'Rate'],
      ['1', 'Cement, 42.5R "BUA"', '9800'],
      ['2', 'Two\nlines', '1'],
    ])
  })

  it('takes CRLF and a trailing newline without an empty last row', () => {
    expect(parseCsv('a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
    expect(parseCsv('a,,c\n')).toEqual([['a', '', 'c']])
  })

  it('drops the UTF-8 byte-order mark and keeps ₦', () => {
    const bytes = new TextEncoder().encode('\ufeffRate\n"₦9,800"')
    expect(parseCsv(decodeCsv(bytes))).toEqual([['Rate'], ['₦9,800']])
  })

  it('reads a Windows-1252 file (Excel on Windows) when it is not UTF-8', () => {
    // "Café" in Windows-1252: é is 0xE9, not valid UTF-8 on its own.
    const bytes = new Uint8Array([0x43, 0x61, 0x66, 0xe9, 0x0a, 0x31])
    expect(parseCsv(decodeCsv(bytes))).toEqual([['Café'], ['1']])
  })
})
