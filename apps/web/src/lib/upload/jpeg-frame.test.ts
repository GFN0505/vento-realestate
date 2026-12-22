import { describe, expect, it } from 'vitest'
import { JFIF, jpeg, segment } from './jpeg.test-helpers'
import { jpegFrame } from './jpeg-frame'
import { decodeSize } from './resize-photo'

const buffer = (bytes: Uint8Array) => bytes.slice().buffer

/** SOF0 for a width × height image: precision, height, width, one component. */
const sof = (width: number, height: number) =>
  segment(0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0])

/** An Exif segment holding only the orientation tag (little-endian, as Android writes it). */
const orientation = (value: number) =>
  segment(0xe1, [
    ...[0x45, 0x78, 0x69, 0x66, 0, 0],
    ...[0x49, 0x49, 42, 0, 8, 0, 0, 0],
    ...[1, 0],
    ...[0x12, 0x01, 3, 0, 1, 0, 0, 0, value, 0, 0, 0],
    ...[0, 0, 0, 0],
  ])

describe('jpegFrame', () => {
  it('reads the size from the frame header', () => {
    expect(jpegFrame(buffer(jpeg([JFIF, sof(4000, 3000)])))).toEqual({ width: 4000, height: 3000 })
  })

  it('swaps it when the camera turned the picture a quarter turn', () => {
    const turned = jpeg([orientation(6), sof(4000, 3000)])
    expect(jpegFrame(buffer(turned))).toEqual({ width: 3000, height: 4000 })
    const upsideDown = jpeg([orientation(3), sof(4000, 3000)])
    expect(jpegFrame(buffer(upsideDown))).toEqual({ width: 4000, height: 3000 })
  })

  it('gives nothing for a file it cannot read', () => {
    expect(jpegFrame(buffer(jpeg([JFIF])))).toBeNull()
    expect(jpegFrame(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer)).toBeNull()
  })
})

describe('decodeSize', () => {
  it('decodes a big photo straight to the full size, a small one as it is', () => {
    expect(decodeSize({ width: 4000, height: 3000 })).toEqual({ width: 1600, height: 1200 })
    expect(decodeSize({ width: 3000, height: 4000 })).toEqual({ width: 1200, height: 1600 })
    expect(decodeSize({ width: 1200, height: 900 })).toBeNull()
    expect(decodeSize(null)).toBeNull()
  })
})
