import { GOODS_MESSAGES } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { milliToPercent, parseMilli, percentToMilli } from './goods-quantity'
import {
  type GoodsValues,
  goodsPayload,
  goodsProblems,
  type LineValues,
  newGoodsValues,
  type SetupPo,
  valuesFromPayload,
} from './goods-values'

const CEMENT = '01938000-0000-7000-8000-0000000000c2'
const PILING = '01938000-0000-7000-8000-0000000000c3'

/** PO-0007: 2,000 bags of cement (400 left) and 400 m of piling work (all left). */
const po: SetupPo = {
  id: '01938000-0000-7000-8000-0000000000c1',
  reference: 'PO-0007',
  project: { id: '01938000-0000-7000-8000-0000000000b1', name: 'Victoria Gardens Phase 2' },
  vendorName: 'BUA Distributors Ltd',
  deliverBy: '2026-12-05',
  approvedOn: '2026-11-26',
  lines: [
    {
      id: CEMENT,
      kind: 'goods',
      description: 'Cement 42.5R',
      unit: 'bag',
      quantity: '2000.000',
      left: '400.000',
    },
    {
      id: PILING,
      kind: 'work',
      description: 'Bored piles',
      unit: 'm',
      quantity: '400.000',
      left: '400.000',
    },
  ],
}

const none = new Map<string, number>()

/** The values with line `i` changed. */
function withLine(values: GoodsValues, i: number, patch: Partial<LineValues>): GoodsValues {
  return { ...values, lines: values.lines.map((l, at) => (at === i ? { ...l, ...patch } : l)) }
}

describe('goods values', () => {
  it('pre-fills each line with what is left, less what waits on this phone', () => {
    const values = newGoodsValues(po, 'Halima Yusuf', new Map([[CEMENT, 150_000]]))
    expect(values.lines.map((l) => l.accepted)).toEqual(['250', '400'])
    expect(values.signedForBy).toBe('Halima Yusuf')
  })

  it('reads typed quantities in thousandths, with commas and up to 3 decimals', () => {
    expect(parseMilli('1,200')).toBe(1_200_000)
    expect(parseMilli('12.5')).toBe(12_500)
    expect(parseMilli('')).toBe(0)
    expect(parseMilli('1.2345')).toBeNull()
    expect(parseMilli('-3')).toBeNull()
    expect(parseMilli('2,5')).toBeNull()
    expect(parseMilli('12,00')).toBeNull()
    expect(parseMilli('1,200,000.5')).toBe(1_200_000_500)
  })

  it('turns a percent of the order into a quantity to 3 decimals, rounding half up', () => {
    expect(percentToMilli('400.000', '40')).toBe(160_000)
    expect(percentToMilli('333.000', '33.333')).toBe(110_999)
    expect(percentToMilli('0.007', '50')).toBe(4)
    expect(percentToMilli('99999999999.999', '100')).toBe(99_999_999_999_999)
    expect(percentToMilli('400.000', '101')).toBeNull()
    expect(percentToMilli('400.000', 'forty')).toBeNull()
    expect(milliToPercent('400.000', 160_000)).toBe('40')
    expect(milliToPercent('400.000', 50_000)).toBe('12.5')
  })

  it('refuses more than is left with the server’s words', () => {
    let values = newGoodsValues(po, 'Halima Yusuf')
    values = withLine(values, 0, { accepted: '401' })
    expect(goodsProblems(values, po, none, 1)['lines.0.accepted']).toBe(
      'Only 400 bags are left on PO-0007 for Cement 42.5R. Raise another PO for the extra.',
    )
  })

  it('asks why a rejection happened, and what was wrong for Other', () => {
    let values = newGoodsValues(po, 'Halima Yusuf')
    values = withLine(values, 0, { rejected: '20' })
    expect(goodsProblems(values, po, none, 1)['lines.0.rejectReason']).toBe(
      GOODS_MESSAGES.rejectReason,
    )
    values = withLine(values, 0, { rejectReason: 'other' })
    expect(goodsProblems(values, po, none, 1)['lines.0.rejectNote']).toBe(GOODS_MESSAGES.rejectNote)
  })

  it('needs a photo of the delivery note, a signer and something received', () => {
    let values = newGoodsValues(po, ' ')
    values = { ...values, lines: values.lines.map((l) => ({ ...l, accepted: '0' })) }
    expect(goodsProblems(values, po, none, 0)).toMatchObject({
      photos: 'Add a photo of the delivery note.',
      signedForBy: GOODS_MESSAGES.signedFor,
      form: GOODS_MESSAGES.nothingReceived,
    })
  })

  it('becomes the receive request: lines with something on them, quantities to 3 decimals', () => {
    let values = newGoodsValues(po, ' Halima Yusuf ')
    values = withLine(values, 0, { accepted: '380', rejected: '20', rejectReason: 'damaged' })
    values = withLine(values, 1, { mode: 'percent', percent: '0' })
    values = { ...values, deliveryNoteNumber: ' BUA-DN-77120 ' }
    expect(goodsPayload(values, po, '2026-12-06')).toEqual({
      purchaseOrderId: po.id,
      receivedOn: '2026-12-06',
      deliveryNoteNumber: 'BUA-DN-77120',
      signedForBy: 'Halima Yusuf',
      lines: [
        {
          poLineId: CEMENT,
          accepted: '380.000',
          rejected: '20.000',
          rejectReason: 'damaged',
          rejectNote: null,
        },
      ],
    })
  })

  it('gives Edit and send again the values the refused delivery held', () => {
    let values = newGoodsValues(po, 'Halima Yusuf')
    values = withLine(values, 0, {
      accepted: '380',
      rejected: '20',
      rejectReason: 'other',
      rejectNote: 'Torn',
    })
    const back = valuesFromPayload(po, goodsPayload(values, po, '2026-12-06'))
    expect(back.lines[0]).toMatchObject({
      accepted: '380',
      rejected: '20',
      rejectReason: 'other',
      rejectNote: 'Torn',
    })
    expect(back.lines[1]).toMatchObject({ accepted: '400' })
  })
})
