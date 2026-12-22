import { describe, expect, it } from 'vitest'
import {
  type BoqCells,
  type BoqCheckContext,
  checkBoqRows,
  countBoqImport,
  mappingProblem,
  parseMoneyText,
  parseQuantityText,
  phaseFromSection,
} from './boq-import'
import { PROJECT_PHASES } from './catalog'

const ctx: BoqCheckContext = {
  phases: [...PROJECT_PHASES],
  areas: [{ id: 'area-c', name: 'Block C' }],
  materials: [{ id: 'cement', name: 'Cement 42.5R', unit: 'bag' }],
}

const rows = (list: BoqCells[]) => list.map((cells, i) => ({ rowNumber: i + 7, cells, fixes: {} }))
const codes = (r: { problems: { code: string }[] } | undefined) => r?.problems.map((p) => p.code)

describe('reading money and quantities', () => {
  it('reads ₦, N, spaces and commas, and refuses brackets and letters', () => {
    for (const text of ['₦9,800.00', 'N9,800', '9 800', '9,800', 'NGN 9800']) {
      expect(parseMoneyText(text), text).toEqual({ ok: true, value: '9800.00', rounded: false })
    }
    expect(parseMoneyText('(9,800)')).toEqual({ ok: false, reason: 'negative' })
    expect(parseMoneyText('9,8OO')).toEqual({ ok: false, reason: 'unreadable' })
    expect(parseMoneyText('')).toBeNull()
  })

  it('rounds a rate to the kobo and a quantity to 3 decimals, saying so', () => {
    expect(parseMoneyText('8600.005')).toEqual({ ok: true, value: '8600.01', rounded: true })
    expect(parseQuantityText('12.34567')).toEqual({ ok: true, value: '12.346', rounded: true })
    expect(parseMoneyText('1234567890123')).toEqual({ ok: false, reason: 'too_large' })
  })
})

describe('bill headings to phases', () => {
  it('reads the catalog and the QS keywords', () => {
    expect(phaseFromSection('Bill No. 1: Preliminaries')).toBe('site_prep')
    expect(phaseFromSection('Bill No. 2: Substructure')).toBe('substructure')
    expect(phaseFromSection('Bill No. 4: Frame')).toBe('superstructure')
    expect(phaseFromSection('Roof drainage')).toBe('roofing')
    expect(phaseFromSection('Plumbing and drainage')).toBe('mep')
    expect(phaseFromSection('External works and fencing')).toBe('external_works')
    expect(phaseFromSection('MEP')).toBe('mep')
    expect(phaseFromSection('Bill No. 9: Sundries')).toBeNull()
  })
})

describe('the column mapping', () => {
  it('needs a description, and an amount or unit, quantity and rate, each column once', () => {
    expect(mappingProblem({ description: 'B', unit: 'C', quantity: 'D', rate: 'E' })).toBeNull()
    expect(mappingProblem({ description: 'B', amount: 'F' })).toBeNull()
    expect(mappingProblem({ unit: 'C', quantity: 'D', rate: 'E' })).toBe(
      'Map a column to Description.',
    )
    expect(mappingProblem({ description: 'B', quantity: 'D' })).toBe(
      'Map Unit, Quantity and Rate, or map Amount.',
    )
    expect(mappingProblem({ description: 'B', amount: 'B' })).toBe(
      'Map each column to one field only.',
    )
  })
})

describe('checking rows', () => {
  it('carries a heading’s section and phase down, and skips a subtotal', () => {
    const checked = checkBoqRows(
      rows([
        { description: 'Bill No. 3: Frame' },
        {
          description: 'Cement 42.5R for columns',
          unit: 'bag',
          quantity: '100',
          rate: '8600',
          material: 'cement 42.5r',
        },
        { description: 'Formwork', unit: 'm²', quantity: '10', rate: '1000' },
        { description: 'Total carried to collection', amount: '870,000.00' },
        { description: 'Anything', amount: '1' },
      ]),
      ctx,
    )
    expect(checked.map((r) => [r.kind, r.status, r.phase])).toEqual([
      ['heading', 'skipped', 'superstructure'],
      ['item', 'ready', 'superstructure'],
      ['item', 'ready', 'superstructure'],
      ['subtotal', 'skipped', null],
      // An amount alone that isn't a subtotal: a lump sum.
      ['item', 'ready', 'superstructure'],
    ])
    expect(checked[1]).toMatchObject({
      material: { id: 'cement' },
      values: { amount: '860000.00', section: 'Bill No. 3: Frame' },
    })
    expect(checked[4]?.values).toMatchObject({ quantity: '1.000', unit: 'sum', rate: '1.00' })
  })

  it('skips an unnamed subtotal of two or more items above it, saying so', () => {
    const checked = checkBoqRows(
      rows([
        { description: 'Bill No. 2: Substructure' },
        { description: 'Excavation', unit: 'm³', quantity: '5', rate: '100' },
        { description: 'Backfill', unit: 'm³', quantity: '5', rate: '100' },
        { description: '', amount: '1,000.00' },
      ]),
      ctx,
    )
    expect(checked[3]).toMatchObject({ kind: 'subtotal', status: 'skipped' })
    expect(checked[3]?.problems).toEqual([
      expect.objectContaining({ code: 'read_as_subtotal', severity: 'note' }),
    ])
  })

  it('keeps equal lump sums one after another as items, and a row with an item ref', () => {
    const checked = checkBoqRows(
      rows([
        { description: 'Bill No. 8: Handover' },
        { description: 'Cleaning', amount: '500,000' },
        { description: 'Manuals', amount: '500,000' },
        { description: 'Snagging', amount: '1,000,000' },
        { itemRef: '8.4', description: 'Retention', amount: '2,000,000' },
      ]),
      ctx,
    )
    // Manuals equals the one item above it: an item. Snagging equals the two above and has no
    // ref: read as their subtotal (with a note; Mark as item brings it back). Retention has a ref.
    expect(checked.map((r) => r.kind)).toEqual(['heading', 'item', 'item', 'subtotal', 'item'])
  })

  it('lets a person bring a subtotal back as an item, or mark a row as a subtotal', () => {
    const checked = checkBoqRows(
      [
        { rowNumber: 1, cells: { description: 'Bill No. 8: Handover' }, fixes: {} },
        { rowNumber: 2, cells: { description: 'Cleaning', amount: '500' }, fixes: {} },
        { rowNumber: 3, cells: { description: 'Manuals', amount: '500' }, fixes: {} },
        {
          rowNumber: 4,
          cells: { description: 'Snagging', amount: '1,000' },
          fixes: { kind: 'item' },
        },
        {
          rowNumber: 5,
          cells: { description: 'Page total', unit: 'sum', quantity: '1', rate: '2000' },
          fixes: { kind: 'subtotal' },
        },
      ],
      ctx,
    )
    expect(checked.map((r) => r.kind)).toEqual(['heading', 'item', 'item', 'item', 'subtotal'])
  })

  it('reads subtotal words strictly: "Refuse collection" and "Total station hire" stay items', () => {
    const checked = checkBoqRows(
      rows([
        { description: 'Bill No. 7: External works' },
        { description: 'Refuse collection', amount: '120,000' },
        { description: 'Total station hire', amount: '90,000' },
        { description: 'Total carried to collection', amount: '210,000' },
        { description: 'Sub-total', amount: '210,000' },
      ]),
      ctx,
    )
    expect(checked.map((r) => r.kind)).toEqual(['heading', 'item', 'item', 'subtotal', 'subtotal'])
  })
})

describe('headings, review fixes', () => {
  it('keeps the phase above under a heading that doesn’t read as one', () => {
    const checked = checkBoqRows(
      rows([
        { description: 'Bill No. 2: Substructure' },
        { description: 'Bill No. 2A: Sundries' },
        { description: 'Blinding', unit: 'm²', quantity: '1', rate: '1' },
      ]),
      ctx,
    )
    expect(checked[2]).toMatchObject({
      phase: 'substructure',
      status: 'ready',
      values: { section: 'Bill No. 2A: Sundries' },
    })
  })

  it('matches phase words whole: waterproofing, damp proof and door frames aren’t roofing or the frame', () => {
    expect(phaseFromSection('Waterproofing to basement')).toBe(null)
    expect(phaseFromSection('Damp proof course')).toBe(null)
    expect(phaseFromSection('Door frames and architraves')).toBe(null)
    expect(phaseFromSection('Roofs and gutters')).toBe('roofing')
  })

  it('reads every row under a collection or summary heading as a subtotal', () => {
    const checked = checkBoqRows(
      rows([
        { description: 'Bill No. 2: Substructure' },
        { description: 'Excavation', unit: 'm³', quantity: '1', rate: '1' },
        { description: 'Collection' },
        { description: 'Page 1', amount: '1.00' },
        { description: 'Page 2', unit: 'sum', quantity: '1', rate: '5' },
        { description: 'Bill No. 3: Frame' },
        { description: 'Columns', unit: 'nr', quantity: '1', rate: '1' },
      ]),
      ctx,
    )
    expect(checked.map((r) => r.kind)).toEqual([
      'heading',
      'item',
      'heading',
      'subtotal',
      'subtotal',
      'heading',
      'item',
    ])
  })

  it('makes a heading with hidden characters, and its items, need fixing', () => {
    const checked = checkBoqRows(
      rows([
        { description: 'Bill No. 2: Substructure\u202e' },
        { description: 'Excavation', unit: 'm³', quantity: '1', rate: '1' },
      ]),
      ctx,
    )
    expect(checked.map((r) => r.status)).toEqual(['needs_fix', 'needs_fix'])
    expect(countBoqImport(checked)).toMatchObject({ needsFix: 2, ready: 0 })
  })
})

describe('cells, review fixes', () => {
  const item = (cells: BoqCells) =>
    checkBoqRows(rows([{ description: 'Bill No. 2: Substructure' }, cells]), ctx)[1]

  it('makes a too-long specification or item ref need fixing, never ready', () => {
    const base = { description: 'Excavation', unit: 'm³', quantity: '1', rate: '1' }
    expect(item({ ...base, specification: 'x'.repeat(501) })?.status).toBe('needs_fix')
    expect(item({ ...base, itemRef: '1'.repeat(21) })?.status).toBe('needs_fix')
  })

  it('checks a lump sum’s unit and names it', () => {
    expect(item({ description: 'Hoarding', unit: 'x'.repeat(17), amount: '5' })?.status).toBe(
      'needs_fix',
    )
    expect(item({ description: 'Hoarding', unit: 'item', amount: '5' })?.problems[0]?.message).toBe(
      'Read as a lump sum: 1 item at ₦5.00.',
    )
  })

  it('refuses a rate worked out from the amount that is too large', () => {
    expect(
      item({ description: 'Tiny', unit: 'm', quantity: '0.001', amount: '999,999,999,999' }),
    ).toMatchObject({
      status: 'needs_fix',
      problems: [expect.objectContaining({ code: 'rate_too_large' })],
    })
  })

  it('reads "1.234,56" as ambiguous, a dash as nil, and says a huge quantity is too large', () => {
    expect(parseMoneyText('1.234,56')).toEqual({ ok: false, reason: 'ambiguous' })
    expect(parseMoneyText('9,8')).toEqual({ ok: false, reason: 'ambiguous' })
    expect(parseMoneyText('₦ -')).toEqual({ ok: true, value: '0.00', rounded: false })
    expect(
      item({ description: 'Cement', unit: 'bag', quantity: '1', rate: '1.234,56' })?.problems[0]
        ?.message,
    ).toBe('Can\'t tell where the point is in "1.234,56". Use 1,234.56 or 1234.56.')
    expect(
      item({ description: 'Sand', unit: 'm³', quantity: '123456789012', rate: '1' })?.problems[0]
        ?.message,
    ).toBe('This quantity is too large: use up to 11 digits before the point.')
  })

  it('leaves a material with hidden characters unlinked, and caps new materials at 200', () => {
    const hidden = item({
      description: 'Cement',
      unit: 'bag',
      quantity: '1',
      rate: '1',
      material: 'Cem\u202eent',
    })
    expect(hidden).toMatchObject({ status: 'ready', material: null })
    expect(hidden?.problems[0]?.code).toBe('material_hidden_characters')
    const many = checkBoqRows(
      rows([
        { description: 'Bill No. 2: Substructure' },
        ...Array.from({ length: 201 }, (_, i) => ({
          description: `Item ${i}`,
          unit: 'nr',
          quantity: '1',
          rate: '1',
          material: `Material ${i}`,
        })),
      ]),
      ctx,
    )
    expect(
      many.filter((r) => r.status === 'needs_fix').map((r) => r.problems.at(-1)?.code),
    ).toEqual(['too_many_new_materials'])
    expect(countBoqImport(many).newMaterials).toBe(200)
  })

  it('asks for a phase under an unreadable heading, and for an unreadable rate', () => {
    const checked = checkBoqRows(
      rows([
        { description: 'Bill No. 9: Sundries' },
        { description: 'Scaffold hire', unit: 'week', quantity: '4', rate: '9,8OO' },
      ]),
      ctx,
    )
    expect(checked[1]?.status).toBe('needs_fix')
    expect(codes(checked[1])).toEqual(['rate_unreadable', 'phase_missing'])
    expect(checked[1]?.problems[0]?.message).toBe('Can\'t read "9,8OO" as a rate. Type the number.')
  })

  it('keeps quantity × rate when the file’s amount differs by more than ₦1, with a note', () => {
    const [, item] = checkBoqRows(
      rows([
        { description: 'Bill No. 3: Frame' },
        {
          description: 'Cement',
          unit: 'bag',
          quantity: '18,400',
          rate: '9,800',
          amount: '180,330,000',
        },
      ]),
      ctx,
    )
    expect(item).toMatchObject({ status: 'ready', values: { amount: '180320000.00' } })
    expect(item?.problems[0]).toMatchObject({ code: 'amount_differs', severity: 'note' })
  })

  it('offers a new material once, refuses an unknown area, and honours the fixes', () => {
    const checked = checkBoqRows(
      [
        { rowNumber: 1, cells: { description: 'Bill No. 6: Finishes' }, fixes: {} },
        {
          rowNumber: 2,
          cells: {
            description: 'Tiles',
            unit: 'm²',
            quantity: '5',
            rate: '7500',
            material: 'Porcelain tile',
          },
          fixes: {},
        },
        {
          rowNumber: 3,
          cells: {
            description: 'Tiles B',
            unit: 'm²',
            quantity: '5',
            rate: '7500',
            material: 'porcelain tile',
            area: 'Block D',
          },
          fixes: {},
        },
        {
          rowNumber: 4,
          cells: {
            description: 'Tiles C',
            unit: 'm²',
            quantity: '5',
            rate: '7500',
            material: 'Porcelain tile',
            area: 'Block D',
          },
          fixes: { material: 'unlinked', areaId: null, phase: 'handover' },
        },
      ],
      ctx,
    )
    expect(checked[1]?.material).toEqual({ newName: 'Porcelain tile' })
    expect(checked[2]).toMatchObject({
      material: { newName: 'Porcelain tile' },
      status: 'needs_fix',
    })
    expect(codes(checked[2])).toContain('area_unknown')
    expect(checked[3]).toMatchObject({
      material: null,
      areaId: null,
      phase: 'handover',
      status: 'ready',
    })
    expect(countBoqImport(checked)).toMatchObject({
      ready: 2,
      needsFix: 1,
      headings: 1,
      newMaterials: 1,
      total: '75000.00',
    })
  })

  it('leaves a material in another unit unlinked, with a note', () => {
    const [, item] = checkBoqRows(
      rows([
        { description: 'Bill No. 2: Substructure' },
        {
          description: 'Cement',
          unit: 'tonne',
          quantity: '2',
          rate: '172000',
          material: 'Cement 42.5R',
        },
      ]),
      ctx,
    )
    expect(item).toMatchObject({ status: 'ready', material: null })
    expect(codes(item)).toEqual(['unit_mismatch'])
  })

  it('refuses a phase the project doesn’t have', () => {
    const [, item] = checkBoqRows(
      rows([
        { description: 'Bill No. 4: Roof' },
        { description: 'Roofing sheet', unit: 'm²', quantity: '1', rate: '1' },
      ]),
      { ...ctx, phases: ['site_prep'] },
    )
    expect(codes(item)).toEqual(['phase_not_on_project'])
  })
})
