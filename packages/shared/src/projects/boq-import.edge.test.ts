import { describe, expect, it } from 'vitest'
import {
  type BoqCells,
  type BoqCheckContext,
  checkBoqRows,
  countBoqImport,
  parseMoneyText,
  parseQuantityText,
  phaseFromSection,
} from './boq-import'
import { PROJECT_PHASES } from './catalog'

// The edges of the BoQ import's text rules: what Nigerian QS files really contain.

const ctx: BoqCheckContext = {
  phases: [...PROJECT_PHASES],
  areas: [{ id: 'area-c', name: 'Block C' }],
  materials: [{ id: 'cement', name: 'Cement 42.5R', unit: 'bag' }],
}
const rows = (list: BoqCells[]) => list.map((cells, i) => ({ rowNumber: i + 7, cells, fixes: {} }))
const codes = (r: { problems: { code: string }[] } | undefined) => r?.problems.map((p) => p.code)
const FRAME: BoqCells = { description: 'Bill No. 3: Frame' }

describe('money text as Nigerian files write it', () => {
  it.each([
    ['₦ 9,800', '9800.00'],
    ['n9800', '9800.00'],
    ['ngn9,800.5', '9800.50'],
    ['N 9,800.00', '9800.00'],
    ['9 800', '9800.00'],
    ['9 800', '9800.00'],
    ['  9,800  ', '9800.00'],
    ['0', '0.00'],
    ['0.00', '0.00'],
    ['₦1', '1.00'],
    ['999,999,999,999.99', '999999999999.99'],
  ])('reads %j as %s', (text, value) => {
    expect(parseMoneyText(text)).toEqual({ ok: true, value, rounded: false })
  })

  it.each([
    ['(9,800)', 'negative'],
    ['N(9,800)', 'negative'],
    ['-9,800', 'negative'],
    ['9,8OO', 'unreadable'],
    ['9.8k', 'unreadable'],
    ['2m', 'unreadable'],
    ['1e3', 'unreadable'],
    ['N/A', 'unreadable'],
    ['nil', 'unreadable'],
    ['₦', 'unreadable'],
    ['N', 'unreadable'],
    ['9,800 NGN', 'unreadable'],
    ['1.2.3', 'unreadable'],
    ['9800.', 'unreadable'],
    ['TBC', 'unreadable'],
    ['1,000,000,000,000', 'too_large'],
  ])('refuses %j as %s', (text, reason) => {
    expect(parseMoneyText(text)).toEqual({ ok: false, reason })
  })

  it('treats blank and whitespace-only cells as no value', () => {
    expect(parseMoneyText(undefined)).toBeNull()
    expect(parseMoneyText(null)).toBeNull()
    expect(parseMoneyText('   ')).toBeNull()
    expect(parseQuantityText('')).toBeNull()
    expect(parseQuantityText(undefined)).toBeNull()
  })

  it('rounds half up to the kobo and flags it, but keeps exact kobo unflagged', () => {
    expect(parseMoneyText('0.005')).toEqual({ ok: true, value: '0.01', rounded: true })
    expect(parseMoneyText('0.004')).toEqual({ ok: true, value: '0.00', rounded: true })
    expect(parseMoneyText('1.10')).toEqual({ ok: true, value: '1.10', rounded: false })
    expect(parseMoneyText('1.100')).toEqual({ ok: true, value: '1.10', rounded: false })
  })

  it('reads quantities with commas and keeps three decimals', () => {
    expect(parseQuantityText('12,000')).toEqual({ ok: true, value: '12000.000', rounded: false })
    expect(parseQuantityText('0.0005')).toEqual({ ok: true, value: '0.001', rounded: true })
    expect(parseQuantityText('0.0004')).toEqual({ ok: true, value: '0.000', rounded: true })
    expect(parseQuantityText('(5)')).toEqual({ ok: false, reason: 'negative' })
    expect(parseQuantityText('123456789012')).toEqual({ ok: false, reason: 'too_large' })
    expect(parseQuantityText('12345678901')).toMatchObject({ ok: true })
  })
})

describe('bill headings to phases, edge cases', () => {
  it('ignores case, spacing and blanks', () => {
    expect(phaseFromSection('  SUBSTRUCTURE ')).toBe('substructure')
    expect(phaseFromSection('Hand Over')).toBe('handover')
    expect(phaseFromSection('')).toBeNull()
    expect(phaseFromSection('   ')).toBeNull()
    expect(phaseFromSection(null)).toBeNull()
    expect(phaseFromSection(undefined)).toBeNull()
  })

  it('puts MEP before external works and roofing before external works', () => {
    expect(phaseFromSection('Electrical and external lighting')).toBe('mep')
    expect(phaseFromSection('Roof drainage')).toBe('roofing')
    expect(phaseFromSection('Surface drainage')).toBe('external_works')
    expect(phaseFromSection('Painting and tiling')).toBe('finishing')
  })
})

describe('classifying rows: items, headings, subtotals', () => {
  it('keeps a line with a quantity and rate an item even when its words say total', () => {
    const [, item] = checkBoqRows(
      rows([
        FRAME,
        { description: 'Total station survey', unit: 'day', quantity: '2', rate: '50,000' },
      ]),
      ctx,
    )
    expect(item).toMatchObject({ kind: 'item', status: 'ready', values: { amount: '100000.00' } })
  })

  it.each([
    'Sub-total',
    'SUBTOTAL',
    'Total',
    'Carried forward',
    'Brought forward',
    'Carried to summary',
    'Collection',
  ])('skips an amount-only line called %j as a subtotal', (description) => {
    const [, sub] = checkBoqRows(rows([FRAME, { description, amount: '123,456.00' }]), ctx)
    expect(sub).toMatchObject({ kind: 'subtotal', status: 'skipped' })
  })

  it('reads a title block line with only words as a heading and never as an item', () => {
    const checked = checkBoqRows(
      rows([
        { description: 'VICTORIA GARDENS PHASE 2' },
        { description: 'Bill of quantities rev 3' },
        { description: '' },
      ]),
      ctx,
    )
    expect(checked.map((r) => r.kind)).toEqual(['heading', 'heading', 'heading'])
    expect(checked.every((r) => r.status === 'skipped')).toBe(true)
  })

  it('keeps the section across a blank line and starts a new one at the next heading', () => {
    const checked = checkBoqRows(
      rows([
        { description: 'Bill No. 2: Substructure' },
        { description: '' },
        { description: 'Excavation', unit: 'm³', quantity: '1', rate: '10' },
        { description: 'Bill No. 5: Roofing' },
        { description: 'Zinc sheets', unit: 'm²', quantity: '1', rate: '10' },
      ]),
      ctx,
    )
    expect(checked.map((r) => r.phase)).toEqual([
      'substructure',
      'substructure',
      'substructure',
      'roofing',
      'roofing',
    ])
    expect(checked[2]?.values.section).toBe('Bill No. 2: Substructure')
    expect(checked[4]?.values.section).toBe('Bill No. 5: Roofing')
  })

  it('lets a phase column on the row beat the section, and a fix beat both', () => {
    const [, byColumn, byFix] = checkBoqRows(
      [
        { rowNumber: 1, cells: FRAME, fixes: {} },
        {
          rowNumber: 2,
          cells: { description: 'Gutter', unit: 'm', quantity: '1', rate: '5', phase: 'Roofing' },
          fixes: {},
        },
        {
          rowNumber: 3,
          cells: { description: 'Gutter', unit: 'm', quantity: '1', rate: '5', phase: 'Roofing' },
          fixes: { phase: 'handover' },
        },
      ],
      ctx,
    )
    expect(byColumn?.phase).toBe('roofing')
    expect(byFix?.phase).toBe('handover')
  })

  it('reads rows in file order even when they arrive shuffled', () => {
    const checked = checkBoqRows(
      [
        {
          rowNumber: 9,
          cells: { description: 'Late item', unit: 'm', quantity: '1', rate: '1' },
          fixes: {},
        },
        { rowNumber: 8, cells: { description: 'Bill No. 3: Frame' }, fixes: {} },
      ],
      ctx,
    )
    expect(checked.map((r) => r.rowNumber)).toEqual([8, 9])
    expect(checked[1]?.phase).toBe('superstructure')
  })

  it('does not carry the running total across a new heading', () => {
    const checked = checkBoqRows(
      rows([
        { description: 'Bill No. 2: Substructure' },
        { description: 'Excavation', unit: 'm³', quantity: '10', rate: '100' },
        { description: 'Bill No. 3: Frame' },
        { description: 'Lump', amount: '1,000.00' },
      ]),
      ctx,
    )
    expect(checked[3]?.kind).toBe('item')
  })

  it('treats an unnamed amount within ₦1 of the section so far as its subtotal, and ₦1.01 away as a lump sum', () => {
    // Two items above it (review: one item and an equal lump sum are both real items).
    const base: BoqCells[] = [
      { description: 'Bill No. 2: Substructure' },
      { description: 'Excavation', unit: 'm³', quantity: '5', rate: '100' },
      { description: 'Backfill', unit: 'm³', quantity: '5', rate: '100' },
    ]
    const near = checkBoqRows(rows([...base, { description: '', amount: '1,001.00' }]), ctx)
    const far = checkBoqRows(rows([...base, { description: 'Extra', amount: '1,001.01' }]), ctx)
    expect(near[3]?.kind).toBe('subtotal')
    expect(far[3]?.kind).toBe('item')
  })
})

describe('lump sums and rates worked out from amounts', () => {
  it('reads an amount alone as 1 sum at that amount, keeping a unit the file gives', () => {
    const [, plain, withUnit] = checkBoqRows(
      rows([
        FRAME,
        { description: 'Provisional sum for testing', amount: '₦2,500,000' },
        { description: 'Site office', unit: 'lot', amount: '750,000.50' },
      ]),
      ctx,
    )
    expect(plain).toMatchObject({
      status: 'ready',
      values: { quantity: '1.000', unit: 'sum', rate: '2500000.00', amount: '2500000.00' },
    })
    expect(codes(plain)).toEqual(['lump_sum'])
    expect(plain?.problems[0]?.message).toBe('Read as a lump sum: 1 sum at ₦2,500,000.00.')
    expect(withUnit?.values).toMatchObject({ unit: 'lot', amount: '750000.50' })
  })

  it('works the rate out of quantity and amount, rounded to the kobo, with a note', () => {
    const [, even, uneven] = checkBoqRows(
      rows([
        FRAME,
        { description: 'Even', unit: 'm', quantity: '4', amount: '10' },
        { description: 'Uneven', unit: 'm', quantity: '3', amount: '10' },
      ]),
      ctx,
    )
    expect(even?.values).toMatchObject({ rate: '2.50', amount: '10.00' })
    expect(codes(even)).toEqual(['rate_from_amount'])
    expect(uneven?.values).toMatchObject({ rate: '3.33', amount: '9.99', fileAmount: '10.00' })
    expect(codes(uneven)).toEqual(['rate_from_amount'])
  })

  it('asks for a quantity when only a rate is given, and for a rate when only a quantity is', () => {
    const [, noQty, noRate] = checkBoqRows(
      rows([
        FRAME,
        { description: 'Item A', unit: 'm', rate: '5' },
        { description: 'Item B', unit: 'm', quantity: '5' },
      ]),
      ctx,
    )
    expect(codes(noQty)).toEqual(['quantity_missing'])
    expect(codes(noRate)).toEqual(['rate_missing'])
    expect(noQty?.status).toBe('needs_fix')
    expect(noRate?.status).toBe('needs_fix')
  })

  it('refuses a quantity of zero or below, and an unreadable amount', () => {
    const [, zero, negative, badAmount] = checkBoqRows(
      rows([
        FRAME,
        { description: 'Zero', unit: 'm', quantity: '0', rate: '5' },
        { description: 'Negative', unit: 'm', quantity: '(3)', rate: '5' },
        { description: 'Bad', unit: 'm', quantity: '1', rate: '5', amount: '5,OO' },
      ]),
      ctx,
    )
    expect(codes(zero)).toEqual(['quantity_zero'])
    expect(codes(negative)).toEqual(['quantity_negative'])
    expect(codes(badAmount)).toContain('amount_unreadable')
    expect(badAmount?.status).toBe('needs_fix')
  })

  it('allows a rate of 0 (a free-issue item) but refuses a negative rate', () => {
    const [, free, credit] = checkBoqRows(
      rows([
        FRAME,
        { description: 'Client-supplied cement', unit: 'bag', quantity: '10', rate: '0' },
        { description: 'Credit', unit: 'bag', quantity: '10', rate: '(5)' },
      ]),
      ctx,
    )
    expect(free).toMatchObject({ status: 'ready', values: { amount: '0.00' } })
    expect(codes(credit)).toEqual(['rate_negative'])
  })

  it('only notes a difference between the file’s amount and quantity × rate above ₦1', () => {
    const item = (amount: string): BoqCells => ({
      description: 'Cement',
      unit: 'bag',
      quantity: '10',
      rate: '100',
      amount,
    })
    const [, exact, edge, over] = checkBoqRows(
      rows([FRAME, item('1,000.00'), item('1,001.00'), item('1,001.01')]),
      ctx,
    )
    expect(codes(exact)).toEqual([])
    expect(codes(edge)).toEqual([])
    expect(codes(over)).toEqual(['amount_differs'])
  })

  it('refuses a quantity × rate beyond what the amount column can hold', () => {
    const [, item] = checkBoqRows(
      rows([FRAME, { description: 'Huge', unit: 'm', quantity: '999,999,999', rate: '999,999' }]),
      ctx,
    )
    expect(codes(item)).toEqual(['amount_too_large'])
    expect(item?.status).toBe('needs_fix')
  })

  it('rounds half-kobo lines the way Postgres does, so totals equal the sum of lines', () => {
    const cells: BoqCells[] = Array.from({ length: 600 }, (_, i) => ({
      description: `Line ${i + 1}`,
      unit: 'm',
      quantity: `${(i % 7) + 1}.${(i % 9) + 1}25`,
      rate: `${100 + (i % 13)}.${(i % 10) * 11 + 5}`.replace(/\.(\d)$/, '.0$1'),
    }))
    const checked = checkBoqRows(rows([FRAME, ...cells]), ctx)
    const sum = checked
      .filter((r) => r.kind === 'item')
      .reduce((total, r) => total + Math.round(Number(r.values.amount) * 100), 0)
    const counts = countBoqImport(checked)
    expect(counts.ready).toBe(600)
    expect(Math.round(Number(counts.total) * 100)).toBe(sum)
    expect(counts.perPhase).toEqual([{ phase: 'superstructure', items: 600, total: counts.total }])
  })
})

describe('units and materials', () => {
  it('matches a material’s unit regardless of case', () => {
    const [, item] = checkBoqRows(
      rows([
        FRAME,
        { description: 'Cement', unit: 'BAG', quantity: '1', rate: '1', material: 'CEMENT 42.5r' },
      ]),
      ctx,
    )
    expect(item?.material).toEqual({ id: 'cement' })
    expect(codes(item)).toEqual([])
  })

  it('leaves the material unlinked, with a note, and does not offer it as new, when the unit differs', () => {
    const [, item, second] = checkBoqRows(
      rows([
        FRAME,
        {
          description: 'Cement',
          unit: 'tonne',
          quantity: '1',
          rate: '1',
          material: 'Cement 42.5R',
        },
        { description: 'Sand', unit: 'tonne', quantity: '1', rate: '1', material: 'Sharp sand' },
      ]),
      ctx,
    )
    expect(item?.material).toBeNull()
    expect(item?.problems[0]?.message).toBe(
      'Cement 42.5R is priced per bag; this item is in tonne. Left unlinked.',
    )
    // A different name is a new material; the mismatch note belongs to the first only.
    expect(second?.material).toEqual({ newName: 'Sharp sand' })
  })

  it('leaves a new name in another unit than its first row unlinked rather than creating two', () => {
    const [, first, second] = checkBoqRows(
      rows([
        FRAME,
        { description: 'Sand', unit: 'tonne', quantity: '1', rate: '1', material: 'Sharp sand' },
        { description: 'Sand', unit: 'trip', quantity: '1', rate: '1', material: 'sharp sand' },
      ]),
      ctx,
    )
    expect(first?.material).toEqual({ newName: 'Sharp sand' })
    expect(second?.material).toBeNull()
    expect(codes(second)).toEqual(['unit_mismatch'])
  })

  it('leaves a one-letter material name unlinked with a note', () => {
    const [, item] = checkBoqRows(
      rows([FRAME, { description: 'Item X', unit: 'm', quantity: '1', rate: '1', material: 'x' }]),
      ctx,
    )
    expect(item).toMatchObject({ status: 'ready', material: null })
    expect(codes(item)).toEqual(['material_name'])
  })

  it('refuses a chosen material that has gone', () => {
    const [, item] = checkBoqRows(
      [
        { rowNumber: 1, cells: FRAME, fixes: {} },
        {
          rowNumber: 2,
          cells: { description: 'Cement', unit: 'bag', quantity: '1', rate: '1' },
          fixes: { material: { id: 'gone' } },
        },
      ],
      ctx,
    )
    expect(codes(item)).toEqual(['material_missing'])
    expect(item?.status).toBe('needs_fix')
  })
})

describe('text cells', () => {
  it('refuses hidden characters, an over-long description and a missing unit or description', () => {
    const [, hidden, long, noUnit, noDescription] = checkBoqRows(
      rows([
        FRAME,
        { description: 'Cement‮x', unit: 'bag', quantity: '1', rate: '1' },
        { description: 'x'.repeat(501), unit: 'bag', quantity: '1', rate: '1' },
        { description: 'No unit', quantity: '1', rate: '1' },
        { description: '', unit: 'bag', quantity: '1', rate: '1' },
      ]),
      ctx,
    )
    expect(codes(hidden)).toContain('hidden_characters')
    expect(codes(long)).toContain('too_long')
    expect(codes(noUnit)).toContain('unit_missing')
    expect(codes(noDescription)).toContain('description_missing')
  })

  it('collapses runs of spaces and newlines in a description', () => {
    const [, item] = checkBoqRows(
      rows([
        FRAME,
        { description: ' Cement\n  for   blockwork ', unit: 'bag', quantity: '1', rate: '1' },
      ]),
      ctx,
    )
    expect(item?.values.description).toBe('Cement for blockwork')
  })
})

describe('the preview’s counts', () => {
  it('leaves skipped and unfixed rows out of Vento’s total, and counts a new material once', () => {
    const checked = checkBoqRows(
      [
        { rowNumber: 1, cells: FRAME, fixes: {} },
        {
          rowNumber: 2,
          cells: { description: 'Item A', unit: 'm', quantity: '1', rate: '100', amount: '150' },
          fixes: {},
        },
        {
          rowNumber: 3,
          cells: { description: 'Item B', unit: 'm', quantity: '1', rate: '200' },
          fixes: { skip: true },
        },
        {
          rowNumber: 4,
          cells: { description: 'Item C', unit: 'm', quantity: '1', rate: '5,OO' },
          fixes: {},
        },
        {
          rowNumber: 5,
          cells: { description: 'Item D', unit: 'm', quantity: '1', rate: '10', material: 'Rebar' },
          fixes: {},
        },
        {
          rowNumber: 6,
          cells: { description: 'Item E', unit: 'm', quantity: '1', rate: '10', material: 'REBAR' },
          fixes: {},
        },
      ],
      ctx,
    )
    expect(countBoqImport(checked)).toMatchObject({
      ready: 3,
      needsFix: 1,
      skipped: 1,
      headings: 1,
      newMaterials: 1,
      total: '120.00',
      // What the file states for the rows not skipped: 150 + (the unreadable row's none) + 10 + 10.
      fileTotal: '170.00',
    })
  })
})
