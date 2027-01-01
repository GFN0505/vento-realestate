import { describe, expect, it } from 'vitest'
import { samplePng } from '@/db/sample-files'
import { stripPngMetadata } from './png-clean'

// B3b: a buyer's PNG keeps only the chunks that draw it (plan §4: photo location data removed).

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0))
const contains = (bytes: Uint8Array, needle: number[]) =>
  bytes.some((_, i) => needle.every((b, j) => bytes[i + j] === b))

/** A chunk with a dummy CRC: the cleaner copies CRCs, it never checks them. */
const chunk = (type: string, body: number[]) => {
  const n = body.length
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255, ...ascii(type), ...body, 0, 0, 0, 0]
}

describe('stripPngMetadata', () => {
  it('drops text and Exif chunks and keeps the picture', () => {
    const png = samplePng()
    const iend = png.length - 12
    const gps = ascii('GPS 6.4698N 3.5852E')
    const withExif = new Uint8Array([
      ...png.subarray(0, iend),
      ...chunk('eXIf', gps),
      ...png.subarray(iend),
    ])
    const clean = stripPngMetadata(withExif)
    expect(clean).not.toBeNull()
    if (!clean) return
    expect(contains(clean, gps)).toBe(false)
    expect(contains(clean, ascii('Description'))).toBe(false)
    expect(contains(clean, ascii('IDAT'))).toBe(true)
    expect(contains(clean.subarray(clean.length - 12), ascii('IEND'))).toBe(true)
  })

  it('refuses what is not a whole PNG', () => {
    const png = samplePng()
    expect(stripPngMetadata(png.subarray(0, png.length - 20))).toBeNull()
    expect(stripPngMetadata(new Uint8Array(ascii('%PDF-1.7')))).toBeNull()
    // IHDR must come first.
    const sig = png.subarray(0, 8)
    expect(stripPngMetadata(new Uint8Array([...sig, ...chunk('IEND', [])]))).toBeNull()
  })
})
