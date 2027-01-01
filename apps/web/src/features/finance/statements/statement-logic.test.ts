import type { StatementField } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { ImportDraft } from '@/features/import/import-draft'
import { linkCandidates } from './line-links'
import { rateOf } from './line-rate'
import { lineClears } from './line-sheets'
import { templatesFor } from './not-buyer-money'
import { headingsOf, mappingFromSaved } from './statement-fields'
import { closingText } from './statement-preview'
import { validateImportStatementSearch, validateStatementSearch } from './statement-search'
import { lineRow } from './statements.fixture'

const ID = '01900000-0000-7000-8000-000000000201'

function draft(headings: string[], mapping: ImportDraft<StatementField>['mapping'] = {}) {
  return {
    file: {
      fileName: 'wema.csv',
      fileBytes: 100,
      fileSha256: 'x',
      sheets: [{ name: 'Sheet1', rows: [headings, ['28/12/2026', 'TRF', '2479167.00', '', '']] }],
    },
    sheet: 0,
    headingRow: 1,
    mapping,
  } satisfies ImportDraft<StatementField>
}

describe('the statement address', () => {
  it('keeps a sale, a sheet or a journal only with its line', () => {
    expect(validateStatementSearch({ sale: ID, sheet: 'not-buyer-money', journal: 'new' })).toEqual(
      {
        tab: undefined,
        page: undefined,
        line: undefined,
        sale: undefined,
        sheet: undefined,
        journal: undefined,
      },
    )
    const open = validateStatementSearch({ tab: 'check', line: ID, journal: 'new' })
    expect(open).toMatchObject({ tab: 'check', line: ID, journal: 'new' })
  })

  it('drops an unknown import step or account', () => {
    expect(validateImportStatementSearch({ account: 'x', step: 'nope' })).toMatchObject({
      account: undefined,
      step: undefined,
    })
  })
})

describe('the column map remembered per account', () => {
  const headings = ['Trans Date', 'Narration', 'Credit', 'Debit', 'Balance']
  const mapped = draft(headings, {
    date: 'A',
    narration: 'B',
    credit: 'C',
    debit: 'D',
    balance: 'E',
  })

  it('lays last time’s headings on a new file, case and spaces ignored', () => {
    const saved = headingsOf(mapped)
    const next = draft(['TRANS DATE', 'narration ', 'Credit', 'Debit', 'Balance'])
    expect(mappingFromSaved(next, saved)).toEqual(mapped.mapping)
  })

  it('asks again when a heading is missing', () => {
    const saved = headingsOf(mapped)
    expect(mappingFromSaved(draft(['Date', 'Narration', 'Credit', 'Debit']), saved)).toBeNull()
    expect(mappingFromSaved(mapped, null)).toBeNull()
  })
})

describe('the closing balance typed by hand', () => {
  it.each([
    ['612,500,000', '612500000.00'],
    ['₦ 1,250.50', '1250.50'],
    ['-45000', '-45000.00'],
    ['(1,250.50)', '-1250.50'],
    ['12.345', null],
  ])('reads %s as %s', (typed, out) => {
    expect(closingText(typed)).toBe(out)
  })
})

describe('a line’s ways through', () => {
  it('offers interest on money in, and charges and WHT on money out', () => {
    expect(templatesFor('credit')).toEqual(['interest_received'])
    expect(templatesFor('debit')).toEqual(['bank_charges', 'wht_deducted'])
  })

  it('never links a settlement Paystack posted to another account', () => {
    const line = lineRow({
      candidates: [
        {
          kind: 'receipt',
          id: ID,
          number: 'RCT-0031',
          buyerName: 'Adaeze Okonkwo',
          receivedOn: '2026-12-27',
        },
        {
          kind: 'settlement',
          id: ID,
          settledOn: '2026-12-28',
          paid: '500000.00',
          otherAccount: 'Access ··1234',
        },
      ],
    })
    expect(linkCandidates(line).map((c) => c.label)).toEqual(['Link to RCT-0031'])
  })

  it('fixes the bank line on the side the money moved', () => {
    const credit = lineClears(lineRow(), 'Wema Bank ··6789')
    expect(credit).toMatchObject({ side: 'debit', ngn: '2479167.00' })
    expect(credit.input).toEqual({ kind: 'statement_line', id: lineRow().id })
    const out = lineClears(lineRow({ direction: 'debit', currency: 'USD' }), 'Wema USD')
    expect(out).toMatchObject({ side: 'credit', ngn: null })
  })

  it('reads a foreign rate only when it is whole', () => {
    expect(rateOf('1,960.25', 'cbn_official', '2026-12-28')).toEqual({
      rate: '1960.25',
      source: 'cbn_official',
      date: '2026-12-28',
    })
    expect(rateOf('0', 'bank', '2026-12-28')).toBeNull()
    expect(rateOf('1960', '', '2026-12-28')).toBeNull()
  })
})
