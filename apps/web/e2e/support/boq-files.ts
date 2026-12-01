import { makeXlsx } from './make-xlsx'

/*
 * Awkward QS files for the Import BoQ specs, all fictional. Each is the kind of thing a real
 * bill throws up: money typed as text, headings that look like items, collection pages, long
 * references and hidden characters.
 */

const HEAD = ['Item', 'Description', 'Unit', 'Qty', 'Rate', 'Amount']

/** Money as people type it: naira signs, commas, an "N", brackets, a dash for nil. */
export const MONEY_TEXT_FILE = makeXlsx([
  {
    name: 'Bill of quantities',
    rows: [
      HEAD,
      [null, 'Bill No. 2: Substructure', null, null, null, null],
      ['2.1', 'Excavate trenches', 'm³', 100, '₦1,500.00', null],
      ['2.2', 'Hardcore filling', 'm³', 50, 'N2,000', null],
      ['2.3', 'Reinforcement allowance', 'tonne', 2, '(500.00)', null],
      ['2.4', 'Rate only: extra over rock', 'm³', 10, '-', null],
      ['2.5', 'Ambiguous format rate', 'nr', 4, '1.234,56', null],
    ],
  },
])

/** "Damp proof", "waterproofing" and "door frames" must not become roofing or the frame. */
export const PHASE_WORDS_FILE = makeXlsx([
  {
    name: 'Bill of quantities',
    rows: [
      HEAD,
      [null, 'Damp proof course and membranes', null, null, null, null],
      ['1', 'Damp proof membrane', 'm²', 200, 800, null],
      [null, 'Waterproofing to basement', null, null, null, null],
      ['2', 'Tanking slurry', 'm²', 100, 1200, null],
      [null, 'Door frames and ironmongery', null, null, null, null],
      ['3', 'Hardwood door frame', 'nr', 12, 18000, null],
      [null, 'Roofing', null, null, null, null],
      ['4', 'Long-span roof sheets', 'm²', 300, 6500, null],
    ],
  },
])

/** Equal consecutive lump sums with item refs are items; a collection page repeats totals. */
export const LUMP_SUMS_FILE = makeXlsx([
  {
    name: 'Bill of quantities',
    rows: [
      HEAD,
      [null, 'Bill No. 1: Substructure', null, null, null, null],
      ['1.1', 'Provisional sum, testing', 'sum', 1, null, 500000],
      ['1.2', 'Provisional sum, surveys', 'sum', 1, null, 500000],
      ['1.3', 'Foundation concrete', 'm³', 10, 80000, 800000],
      [null, 'Collection', null, null, null, null],
      [null, 'Substructure', null, null, null, 1800000],
      [null, 'Total carried to summary', null, null, null, 1800000],
    ],
  },
])

const LONG_REF = Array.from({ length: 40 }, (_, i) => i + 1).join('.')

/** An over-long item ref and unit, and a hidden right-to-left override in a description. */
export const LONG_AND_HIDDEN_FILE = makeXlsx([
  {
    name: 'Bill of quantities',
    rows: [
      HEAD,
      [null, 'Bill No. 3: Superstructure', null, null, null, null],
      [LONG_REF, 'Block walls to columns', 'm²', 10, 5000, null],
      ['3.2', 'Plaster to walls', 'a very long unit of measure that nobody uses', 10, 1000, null],
      ['3.3', `Paint ‮to walls`, 'm²', 10, 700, null],
    ],
  },
])

/** A cover sheet first, a blank row and a merged-looking title row inside the bill. */
export const COVER_AND_GAPS_FILE = makeXlsx([
  { name: 'Cover', rows: [['Fictional Homes Ltd'], ['Bill of quantities']] },
  {
    name: 'Bill 1',
    rows: [
      ['Lekki Pearl · Bill of quantities'],
      [],
      HEAD,
      [null, 'Bill No. 1: Substructure', null, null, null, null],
      ['1.1', 'Blinding concrete', 'm³', 40, 85000, null],
      [],
      ['1.2', 'Mass concrete', 'm³', 20, 90000, null],
    ],
  },
])

/** `count` plain items in one bill, for pagination, timing and the 5,000-row limit. */
export function manyItemsCsv(count: number): Buffer {
  const lines = ['Description,Unit,Qty,Rate,Phase']
  for (let i = 1; i <= count; i += 1)
    lines.push(`Item ${i},nr,${(i % 9) + 1},${100 + (i % 50)},Substructure`)
  return Buffer.from(lines.join('\n'))
}

/** Materials: one in the library (Cement 42.5R), one new, an unknown area. */
export const MATERIAL_AREA_CSV = Buffer.from(
  [
    'Description,Unit,Qty,Rate,Phase,Material,Area',
    'Cement for slab,bag,100,8600,Substructure,Cement 42.5R,',
    'Rare imported tile,m²,10,9000,Finishes,Zebra Marble Tile,',
    'Paint to block,m²,10,700,Finishes,,Block Z',
  ].join('\n'),
)

/** Three rows under one bill the import can't place, and one under another. */
export const ODD_BILLS_FILE = makeXlsx([
  {
    name: 'Bill of quantities',
    rows: [
      HEAD,
      [null, 'Bill No. 9: Odd works', null, null, null, null],
      ['9.1', 'Odd item one', 'nr', 1, 1000, null],
      ['9.2', 'Odd item two', 'nr', 2, 1000, null],
      ['9.3', 'Odd item three', 'nr', 3, 1000, null],
      [null, 'Bill No. 10: More odd works', null, null, null, null],
      ['10.1', 'More odd item', 'nr', 4, 1000, null],
    ],
  },
])
