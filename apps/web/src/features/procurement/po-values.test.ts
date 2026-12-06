import { describe, expect, it } from 'vitest'
import { boqItem } from '@/features/projects/costs/boq.fixture'
import { createInput } from './po-input'
import {
  aboveBoqBy,
  formTotals,
  NO_DEFAULTS,
  type PoForm,
  poForm,
  ratesFor,
  requestLines,
  sameForm,
  suggestLines,
  typedLine,
} from './po-values'
import { pid, poFixture, requestFixture } from './procurement.fixture'

const BUA = {
  id: pid(3),
  name: 'BUA Distributors Ltd',
  vatRegistered: true,
  hasTin: true,
  registration: null,
}

function form(patch: Partial<PoForm> = {}): PoForm {
  return {
    vendor: BUA,
    deliverBy: '2026-12-05',
    areaId: null,
    siteContactName: null,
    siteContactPhone: null,
    paymentTerms: null,
    lines: [
      {
        ...typedLine(pid(103)),
        description: 'Cement',
        unit: 'bag',
        quantity: '2,000',
        rate: '9800',
      },
    ],
    ...patch,
  }
}

describe('New purchase order: values', () => {
  it("turns a request's waiting lines into PO lines, a BoQ line taking its item's phase", () => {
    const item = boqItem({ id: pid(500), phaseId: pid(103), unit: 'bag', rate: '8600.00' })
    const lines = requestLines(requestFixture(), null, new Map([[item.id, item]]), pid(104))
    expect(lines).toMatchObject([
      {
        requestLineId: pid(801),
        boqItemId: pid(500),
        phaseId: pid(103),
        quantity: '2000',
        boqRate: '8600.00',
      },
      {
        requestLineId: pid(802),
        boqItemId: null,
        phaseId: pid(104),
        description: 'Binding wire',
        unit: 'roll',
        quantity: '20',
      },
    ])
    expect(requestLines(requestFixture(), [pid(802)], new Map(), pid(104))).toHaveLength(1)
  })

  it('works out the totals on the kobo, with VAT only once its rate is known', () => {
    const lines = [{ ...form().lines[0], quantity: '2,000', rate: '9800' }] as PoForm['lines']
    expect(formTotals(form({ lines }), NO_DEFAULTS, '7.5000')).toEqual({
      subtotal: '19600000.00',
      vatAmount: '1470000.00',
      total: '21070000.00',
      complete: true,
    })
    expect(formTotals(form({ lines }), NO_DEFAULTS, null)).toMatchObject({
      vatAmount: null,
      total: '19600000.00',
    })
    const notVat = form({ vendor: { ...BUA, vatRegistered: false }, lines })
    expect(formTotals(notVat, NO_DEFAULTS, '7.5000').vatAmount).toBeNull()
  })

  it('prices an untyped rate from the suggestion, and says how far it is above the BoQ', () => {
    const line = {
      ...typedLine(pid(103)),
      boqItemId: pid(500),
      quantity: '10',
      rate: null,
      boqRate: '8600.00',
    }
    const d = {
      ...NO_DEFAULTS,
      rates: [{ rate: '9800.00', source: 'vendor' as const, rateOn: '2026-11-25' }],
    }
    expect(formTotals(form({ lines: [line] }), d, null).subtotal).toBe('98000.00')
    expect(aboveBoqBy('9800', '8600.00')).toBe('1200.00')
    expect(aboveBoqBy('8000', '8600.00')).toBeNull()
    expect(suggestLines([line, typedLine(pid(103)), { ...line, key: 'again' }])).toEqual([
      { boqItemId: pid(500) },
    ])
  })

  it('matches each suggested rate to its own item, so removing a line never moves a rate', () => {
    const cement = { ...typedLine(pid(103)), boqItemId: pid(500) }
    const rebar = { ...typedLine(pid(103)), boqItemId: pid(501) }
    const sand = { ...typedLine(pid(103)), materialId: pid(600) }
    const asked = suggestLines([cement, rebar, sand])
    const answer = [
      { rate: '9800.00', source: 'vendor' as const, rateOn: '2026-11-25' },
      { rate: '1150000.00', source: 'boq' as const, rateOn: null },
      null,
    ]
    expect(ratesFor([cement, rebar, sand], asked, answer).map((r) => r?.rate)).toEqual([
      '9800.00',
      '1150000.00',
      undefined,
    ])
    // Cement removed: the old answer still prices rebar as rebar, never as cement.
    expect(ratesFor([rebar, sand], asked, answer).map((r) => r?.rate)).toEqual([
      '1150000.00',
      undefined,
    ])
    // While a new answer is fetched, the old one prices nothing.
    expect(ratesFor([rebar], suggestLines([rebar]), null)).toEqual([undefined])
  })

  it('leaves a typed line nobody started out of the totals and who approves them', () => {
    const priced = { ...form().lines[0] } as PoForm['lines'][number]
    const blank = typedLine(pid(103))
    expect(formTotals(form({ lines: [priced, blank] }), NO_DEFAULTS, '7.5000')).toMatchObject({
      total: '21070000.00',
      complete: true,
    })
    expect(formTotals(form({ lines: [blank] }), NO_DEFAULTS, null).complete).toBe(false)
  })

  it('asks for the vendor and a quantity before anything is sent', () => {
    const blank = form({
      vendor: null,
      lines: [{ ...typedLine(pid(103)), description: 'Sand', unit: 'trip' }],
    })
    const parsed = createInput(pid(1), blank, NO_DEFAULTS)
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(parsed.problems.vendor).toBe('Choose the vendor')
    expect(parsed.problems['lines.0.quantity']).toBe('Enter the quantity')
  })

  it('fills the site contact and terms from their defaults when nobody typed them', () => {
    const parsed = createInput(pid(1), form(), {
      ...NO_DEFAULTS,
      lastDeliverTo: { siteContactName: 'Halima Yusuf', siteContactPhone: '0803 000 0000' },
      paymentTerms: '30 days after delivery',
    })
    expect(parsed).toMatchObject({
      ok: true,
      input: {
        siteContactName: 'Halima Yusuf',
        paymentTerms: '30 days after delivery',
        lines: [{ quantity: '2000.000', rate: '9800.00' }],
      },
    })
  })

  it('puts a saved draft back in the form exactly, so opening it changes nothing', () => {
    const po = poFixture()
    const a = poForm(po, BUA)
    expect(a.lines[0]).toMatchObject({ quantity: '2000', rate: '9800', phaseId: pid(103) })
    expect(sameForm(a, poForm(po, BUA))).toBe(true)
    expect(sameForm(a, { ...a, deliverBy: '2026-12-06' })).toBe(false)
  })
})
