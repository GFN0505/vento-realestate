import { describe, expect, it } from 'vitest'
import { receiveGoodsInput, reverseGoodsInput } from './goods-schema'
import { GOODS_MESSAGES } from './procurement-catalog'

// The receive form checks its fields without zod (plan §8), using GOODS_MESSAGES; these prove the
// schema refuses with the very same words, so the phone and the server never disagree.

const idN = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`

const valid = {
  clientId: '5b1f1a2e-3c4d-4e5f-8a9b-0c1d2e3f4a5b',
  expectedUserId: idN(1),
  purchaseOrderId: idN(2),
  receivedOn: '2026-12-02',
  savedOnDeviceAt: '2026-12-02T09:30:00.000Z',
  queued: true,
  signedForBy: 'Halima Yusuf',
  lines: [{ poLineId: idN(3), accepted: '1200' }],
  photos: [{ fileId: idN(4), thumbFileId: idN(5) }],
}

const messages = (input: unknown) =>
  receiveGoodsInput.safeParse(input).error?.issues.map((i) => i.message) ?? []

describe('receiveGoodsInput', () => {
  it('normalises quantities to 3 decimals and rejected to 0 when left out', () => {
    const parsed = receiveGoodsInput.parse(valid)
    expect(parsed.lines[0]).toMatchObject({ accepted: '1200.000', rejected: '0.000' })
    expect(parsed.deliveryNoteNumber).toBeUndefined()
  })

  it('asks for a photo of the delivery note, and at most 10', () => {
    expect(messages({ ...valid, photos: [] })).toEqual([GOODS_MESSAGES.photoNeeded])
    const eleven = Array.from({ length: 11 }, (_, i) => ({
      fileId: idN(100 + 2 * i),
      thumbFileId: idN(101 + 2 * i),
    }))
    expect(messages({ ...valid, photos: eleven })).toEqual([GOODS_MESSAGES.tooManyPhotos])
  })

  it('asks why goods were rejected, and for a note when the reason is Other', () => {
    const line = { poLineId: idN(3), accepted: '0', rejected: '5' }
    expect(messages({ ...valid, lines: [line] })).toEqual([GOODS_MESSAGES.rejectReason])
    expect(messages({ ...valid, lines: [{ ...line, rejectReason: 'other' }] })).toEqual([
      GOODS_MESSAGES.rejectNote,
    ])
    expect(messages({ ...valid, lines: [{ ...line, rejectReason: 'damaged' }] })).toEqual([])
  })

  it('needs something accepted or rejected, each PO line once', () => {
    const nothing = { poLineId: idN(3), accepted: '0' }
    expect(messages({ ...valid, lines: [nothing] })).toEqual([GOODS_MESSAGES.nothingReceived])
    const twice = [valid.lines[0], valid.lines[0]]
    expect(messages({ ...valid, lines: twice })).toEqual([GOODS_MESSAGES.lineTwice])
  })

  it('needs who signed for it, and limits the delivery note number', () => {
    expect(messages({ ...valid, signedForBy: 'H' })).toEqual([GOODS_MESSAGES.signedFor])
    expect(messages({ ...valid, deliveryNoteNumber: 'D'.repeat(41) })).toEqual([
      GOODS_MESSAGES.deliveryNoteLong,
    ])
    expect(receiveGoodsInput.parse({ ...valid, deliveryNoteNumber: ' ' }).deliveryNoteNumber).toBe(
      null,
    )
  })

  it('refuses a negative or 4-decimal quantity and unknown fields', () => {
    const bad = (accepted: string) => ({ ...valid, lines: [{ poLineId: idN(3), accepted }] })
    expect(receiveGoodsInput.safeParse(bad('-1')).success).toBe(false)
    expect(receiveGoodsInput.safeParse(bad('1.2345')).success).toBe(false)
    expect(receiveGoodsInput.safeParse({ ...valid, value: '1.00' }).success).toBe(false)
  })
})

describe('reverseGoodsInput', () => {
  it('needs a reason of 3 to 300 characters', () => {
    expect(reverseGoodsInput.safeParse({ id: idN(1), reason: 'no' }).success).toBe(false)
    expect(reverseGoodsInput.safeParse({ id: idN(1), reason: 'Wrong PO' }).success).toBe(true)
  })
})
