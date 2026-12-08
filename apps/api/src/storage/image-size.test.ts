import { describe, expect, it } from 'vitest'
import { sampleJpeg, sampleLogoPng, samplePdf } from '@/db/sample-files'
import { imageWidth } from './image-size'

describe('imageWidth', () => {
  it('reads a PNG’s width from its IHDR', () => {
    expect(imageWidth('png', sampleLogoPng([20, 83, 45], 480, 160))).toBe(480)
  })

  it('reads a JPEG’s width from its frame header', () => {
    expect(imageWidth('jpeg', sampleJpeg([20, 83, 45], 400, 16))).toBe(400)
    expect(imageWidth('jpeg', sampleJpeg([20, 83, 45], 64, 48))).toBe(64)
  })

  it('answers null for anything it can’t read, without throwing', () => {
    expect(imageWidth('png', new Uint8Array([0x89, 0x50]))).toBeNull()
    expect(imageWidth('jpeg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toBeNull()
    expect(
      imageWidth('jpeg', new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 0xff, 0xd9])),
    ).toBeNull()
    expect(imageWidth('pdf', samplePdf('x'))).toBeNull()
  })
})
