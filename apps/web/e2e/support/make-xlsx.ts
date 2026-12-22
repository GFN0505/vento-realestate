import { strToU8 as encode, zipSync } from 'fflate'

/** Bytes in this realm's Uint8Array (under jsdom, TextEncoder hands back Node's, which fflate's zip doesn't accept). */
const strToU8 = (text: string) => new Uint8Array(encode(text))

/*
 * A small .xlsx written in the test (no binary fixture in the repo, and no real data): the
 * parts Excel needs for plain sheets of text and numbers. Text cells go through shared strings,
 * as Excel writes them; numbers are stored as numbers.
 */

/**
 * A cell: text, a number, or a styled or computed one: `{ v, style }` (style `date` is Excel's
 * built-in format 14, `money` is 0.00), `{ f, v }` a formula with its cached value, `{ error }`
 * an error such as "#DIV/0!".
 */
export type XlsxCell =
  | string
  | number
  | null
  | { v: number; style: 'date' | 'money' }
  | { f: string; v: number | string }
  | { error: string }

export type XlsxSheet = { name: string; rows: XlsxCell[][] }

/** `date1904`: the Mac epoch, where serial 0 is 1 Jan 1904. */
export type XlsxOptions = { date1904?: boolean }

const STYLE_INDEX = { date: 1, money: 2 } as const

const xmlText = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function column(i: number): string {
  let n = i + 1
  let out = ''
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

export function makeXlsx(sheets: XlsxSheet[], options: XlsxOptions = {}): Buffer {
  const strings: string[] = []
  const stringIndex = (v: string) => {
    const at = strings.indexOf(v)
    if (at !== -1) return at
    strings.push(v)
    return strings.length - 1
  }
  const sheetXml = (rows: XlsxSheet['rows']) =>
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows
      .map(
        (row, r) =>
          `<row r="${r + 1}">${row
            .map((v, c) => {
              if (v === null || v === '') return ''
              const ref = `${column(c)}${r + 1}`
              if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`
              if (typeof v === 'string') return `<c r="${ref}" t="s"><v>${stringIndex(v)}</v></c>`
              if ('error' in v) return `<c r="${ref}" t="e"><v>${xmlText(v.error)}</v></c>`
              if ('f' in v) {
                return typeof v.v === 'number'
                  ? `<c r="${ref}"><f>${xmlText(v.f)}</f><v>${v.v}</v></c>`
                  : `<c r="${ref}" t="str"><f>${xmlText(v.f)}</f><v>${xmlText(v.v)}</v></c>`
              }
              return `<c r="${ref}" s="${STYLE_INDEX[v.style]}"><v>${v.v}</v></c>`
            })
            .join('')}</row>`,
      )
      .join('')}</sheetData></worksheet>`
  const files: Record<string, Uint8Array> = {}
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s.rows))
  })
  const ns = 'http://schemas.openxmlformats.org'
  files['[Content_Types].xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join('')}</Types>`,
  )
  files['_rels/.rels'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  )
  files['xl/workbook.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships">${options.date1904 ? '<workbookPr date1904="1"/>' : ''}<sheets>${sheets
      .map((s, i) => `<sheet name="${xmlText(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets></workbook>`,
  )
  files['xl/_rels/workbook.xml.rels'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${ns}/package/2006/relationships">${sheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join(
        '',
      )}<Relationship Id="rId${sheets.length + 1}" Type="${ns}/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId${sheets.length + 2}" Type="${ns}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  )
  // Style 0 plain, 1 Excel's built-in date (format 14), 2 the built-in "0.00" (format 2).
  files['xl/styles.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="${ns}/spreadsheetml/2006/main"><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/><xf numFmtId="2" applyNumberFormat="1"/></cellXfs></styleSheet>`,
  )
  files['xl/sharedStrings.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="${ns}/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${strings
      .map((v) => `<si><t xml:space="preserve">${xmlText(v)}</t></si>`)
      .join('')}</sst>`,
  )
  return Buffer.from(zipSync(files))
}
