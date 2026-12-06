import { describe, expect, it } from 'vitest'
import { boqItem } from '@/features/projects/costs/boq.fixture'
import { pid } from './procurement.fixture'
import {
  blankRequest,
  itemLine,
  requestEstimate,
  requestInput,
  typedRequestLine,
} from './request-values'

const TODAY = '2026-12-02'

describe('Request materials: values', () => {
  it('starts needed on site 3 days out, with no items', () => {
    expect(blankRequest(TODAY)).toEqual({
      lines: [],
      neededBy: '2026-12-05',
      areaId: null,
      note: '',
    })
  })

  it('estimates at BoQ rates on the kobo, counting the lines it leaves out', () => {
    const cement = { ...itemLine(boqItem({ rate: '8600.00' })), quantity: '2,000' }
    const sand = { ...itemLine(boqItem({ id: pid(501), rate: '0.35' })), quantity: '3' }
    const wire = {
      ...typedRequestLine(),
      description: 'Binding wire',
      unit: 'roll',
      quantity: '20',
    }
    expect(requestEstimate([cement, sand, wire])).toEqual({ estimate: '17200001.05', notInBoq: 1 })
  })

  it('sends a BoQ line as its item and a typed line with its words', () => {
    const cement = { ...itemLine(boqItem({ id: pid(500) })), quantity: '2,000' }
    const wire = {
      ...typedRequestLine(),
      description: 'Binding wire',
      unit: 'roll',
      quantity: '20',
    }
    const parsed = requestInput(pid(1), { ...blankRequest(TODAY), lines: [cement, wire] })
    expect(parsed).toMatchObject({
      ok: true,
      input: {
        neededBy: '2026-12-05',
        lines: [
          { boqItemId: pid(500), quantity: '2000.000' },
          { description: 'Binding wire', unit: 'roll', quantity: '20.000' },
        ],
      },
    })
  })

  it("puts each problem on its own field: no items, a quantity, a typed item's unit", () => {
    expect(requestInput(pid(1), blankRequest(TODAY))).toMatchObject({
      ok: false,
      problems: { lines: 'Add at least one item' },
    })
    const cement = itemLine(boqItem())
    const wire = { ...typedRequestLine(), description: 'Binding wire', quantity: '20' }
    const parsed = requestInput(pid(1), { ...blankRequest(TODAY), lines: [cement, wire] })
    expect(parsed).toMatchObject({
      ok: false,
      problems: {
        'lines.0.quantity': 'Enter the quantity',
        'lines.1.unit': 'Enter a unit, e.g. bag or tonne',
      },
    })
  })
})
