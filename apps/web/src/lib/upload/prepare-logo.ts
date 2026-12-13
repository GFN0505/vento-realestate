/*
 * A logo picked for Branding (Sales slice 3 plan §2), made ready on this device: PNG or JPEG
 * only (no SVG: it can carry scripts), at least 400 px wide, and anything wider than 1,200 px
 * drawn again at 1,200 so PDFs and the public page stay small. A PNG stays a PNG (logos need
 * their transparency). The server checks all of it again by content.
 */

import { FILE_PURPOSES, tooLargeMessage } from '@vento/shared'

export const LOGO_MAX_BYTES = FILE_PURPOSES.brand_logo.maxBytes
export const LOGO_MIN_WIDTH = 400
export const LOGO_MAX_WIDTH = 1200
export const LOGO_RULE = 'Use a PNG or JPG logo, at least 400 px wide and up to 2 MB.'
export const LOGO_TOO_NARROW = (width: number) =>
  `This logo is ${width} px wide. Use one at least ${LOGO_MIN_WIDTH} px wide.`
export const LOGO_UNREADABLE = "This logo couldn't be read. Save it again as a PNG or JPG."

export class LogoProblem extends Error {}

const PNG = /\.png$/i
const JPEG = /\.jpe?g$/i

/** "image/png", "image/jpeg", or null for anything else (SVG, WebP, HEIC, PDF). */
export function logoType(file: File): 'image/png' | 'image/jpeg' | null {
  if (file.type === 'image/png' || (!file.type && PNG.test(file.name))) return 'image/png'
  if (file.type === 'image/jpeg' || (!file.type && JPEG.test(file.name))) return 'image/jpeg'
  return null
}

/** The width to draw at: unchanged up to the cap, else the cap. Refuses a narrow logo. */
export function logoTarget(width: number, height: number) {
  if (width < LOGO_MIN_WIDTH) throw new LogoProblem(LOGO_TOO_NARROW(width))
  if (width <= LOGO_MAX_WIDTH) return null
  // The width is what's capped, whatever the shape: a tall crest keeps its height in proportion.
  return {
    width: LOGO_MAX_WIDTH,
    height: Math.max(1, Math.round((height * LOGO_MAX_WIDTH) / width)),
  }
}

/** Over 2 MB is refused before anything is decoded: a huge image could stall a phone. */
export function assertLogoSize(sizeBytes: number) {
  if (sizeBytes > LOGO_MAX_BYTES) throw new LogoProblem(tooLargeMessage(sizeBytes, 'brand_logo'))
}

export async function prepareLogoFile(file: File): Promise<File> {
  const type = logoType(file)
  if (!type) throw new LogoProblem(LOGO_RULE)
  assertLogoSize(file.size)
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new LogoProblem(LOGO_UNREADABLE)
  }
  try {
    const target = logoTarget(bitmap.width, bitmap.height)
    if (!target) return file
    const canvas = document.createElement('canvas')
    canvas.width = target.width
    canvas.height = target.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, target.width, target.height)
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, type, type === 'image/jpeg' ? 0.9 : undefined),
    )
    if (!blob) return file
    return new File([blob], file.name, { type, lastModified: file.lastModified })
  } finally {
    bitmap.close()
  }
}
