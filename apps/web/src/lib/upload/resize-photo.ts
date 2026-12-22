import { type Frame, jpegFrame } from './jpeg-frame'

// Decode, turn upright and re-encode a photo (decision 0032). Site photos twice: the full photo,
// long edge 1,600 px at JPEG quality 0.8 (about 400 KB), and the thumbnail, 400 px at 0.7 (about
// 25 KB). A KYC ID photo once, at 2,400 px so the print stays legible (Sales slice 2 plan §2).
// A big JPEG is decoded straight to 1,600 px (a 12-megapixel decode is about 48 MB, too much for
// a mid-range phone with ten photos), and the thumbnail is drawn from that. Re-encoding writes
// no camera metadata. Runs in the photo worker, or on the page when the browser has no
// OffscreenCanvas.

export const FULL_SIZE = { longEdge: 1600, quality: 0.8 } as const
export const THUMB_SIZE = { longEdge: 400, quality: 0.7 } as const
export const ID_PHOTO_SIZE = { longEdge: 2400, quality: 0.85 } as const

export type PhotoSize = { longEdge: number; quality: number }

export type Encoded = { full: Blob; thumb: Blob; width: number; height: number }

/** Scales down (never up) so the longer edge is at most `longEdge`. */
export function fitSize(width: number, height: number, longEdge: number) {
  const scale = Math.min(1, longEdge / Math.max(width, height, 1))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/** The size to decode a photo at: the largest one made, when it's smaller than the original. */
export function decodeSize(
  frame: Frame | null,
  longEdge: number = FULL_SIZE.longEdge,
): { width: number; height: number } | null {
  if (!frame) return null
  const target = fitSize(frame.width, frame.height, longEdge)
  return target.width < frame.width ? target : null
}

const HEAD_BYTES = 128 * 1024

/**
 * Decodes upright, at the full photo's size where the header says how big it is. A browser that
 * applied the size before turning the picture would hand back the wrong shape: that one is
 * decoded again as is.
 */
async function decode(file: Blob, longEdge: number): Promise<ImageBitmap> {
  const target = decodeSize(jpegFrame(await file.slice(0, HEAD_BYTES).arrayBuffer()), longEdge)
  if (target) {
    const small = await createImageBitmap(file, {
      imageOrientation: 'from-image',
      resizeWidth: target.width,
      resizeHeight: target.height,
      resizeQuality: 'high',
    }).catch(() => null)
    if (small && small.width === target.width && small.height === target.height) return small
    small?.close()
  }
  // `from-image` applies the camera's orientation, so the pixels are upright before the tag goes.
  return createImageBitmap(file, { imageOrientation: 'from-image' })
}

type Surface = {
  draw(bitmap: ImageBitmap, width: number, height: number): void
  jpeg(quality: number): Promise<Blob>
}

function offscreen(width: number, height: number): Surface {
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no 2d context')
  return {
    draw(bitmap, w, h) {
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bitmap, 0, 0, w, h)
    },
    jpeg: (quality) => canvas.convertToBlob({ type: 'image/jpeg', quality }),
  }
}

function onPage(width: number, height: number): Surface {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no 2d context')
  return {
    draw(bitmap, w, h) {
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bitmap, 0, 0, w, h)
    },
    jpeg: (quality) =>
      new Promise((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', quality),
      ),
  }
}

export async function encodePhoto(file: Blob): Promise<Encoded> {
  const bitmap = await decode(file, FULL_SIZE.longEdge)
  try {
    const make = typeof OffscreenCanvas === 'function' ? offscreen : onPage
    const fullSize = fitSize(bitmap.width, bitmap.height, FULL_SIZE.longEdge)
    const thumbSize = fitSize(bitmap.width, bitmap.height, THUMB_SIZE.longEdge)
    const full = make(fullSize.width, fullSize.height)
    full.draw(bitmap, fullSize.width, fullSize.height)
    const thumb = make(thumbSize.width, thumbSize.height)
    thumb.draw(bitmap, thumbSize.width, thumbSize.height)
    return {
      full: await full.jpeg(FULL_SIZE.quality),
      thumb: await thumb.jpeg(THUMB_SIZE.quality),
      ...fullSize,
    }
  } finally {
    bitmap.close()
  }
}

/**
 * One JPEG at `size`, written fresh: no camera metadata (place, time, device) survives. A HEIC,
 * PNG or WebP the browser can decode comes out as a JPEG too; one it can't decode throws.
 */
export async function encodeOne(file: Blob, size: PhotoSize): Promise<Blob> {
  const bitmap = await decode(file, size.longEdge)
  try {
    const make = typeof OffscreenCanvas === 'function' ? offscreen : onPage
    const fit = fitSize(bitmap.width, bitmap.height, size.longEdge)
    const surface = make(fit.width, fit.height)
    surface.draw(bitmap, fit.width, fit.height)
    return await surface.jpeg(size.quality)
  } finally {
    bitmap.close()
  }
}
