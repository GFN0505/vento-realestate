import { describe, expect, it, vi } from 'vitest'
import { exifSegment, JFIF, jpeg } from './jpeg.test-helpers'
import { jpegSegments } from './jpeg-clean'
import {
  HEIC_UNREADABLE,
  jpegName,
  PHOTO_UNREADABLE,
  PhotoUnreadable,
  preparePhotoFile,
} from './prepare-photo'
import { ID_PHOTO_SIZE } from './resize-photo'

const withGps = () =>
  new Blob(
    [jpeg([JFIF, exifSegment(true, { lat: [6, 26, 50, 'N'], lng: [3, 28, 22, 'E'] })]) as BlobPart],
    {
      type: 'image/jpeg',
    },
  )

describe('preparePhotoFile', () => {
  it('passes a PDF through untouched', async () => {
    const pdf = new File(['%PDF-1.7'], 'cac.pdf', { type: 'application/pdf' })
    const encode = vi.fn()
    await expect(preparePhotoFile(pdf, ID_PHOTO_SIZE, encode)).resolves.toBe(pdf)
    expect(encode).not.toHaveBeenCalled()
  })

  it('writes a photo again as a JPEG with no camera metadata', async () => {
    const photo = new File(['raw'], 'IMG_2041.HEIC', { type: 'image/heic' })
    const out = await preparePhotoFile(photo, ID_PHOTO_SIZE, async () => withGps())
    expect(out.name).toBe('IMG_2041.jpg')
    expect(out.type).toBe('image/jpeg')
    const walk = jpegSegments(new Uint8Array(await out.arrayBuffer()))
    expect(walk?.segments.map((s) => s.marker)).not.toContain(0xe1)
  })

  it('reads a HEIC typed only as a generic file by its name', async () => {
    const heic = new File(['raw'], 'IMG_7.heic', { type: 'application/octet-stream' })
    const out = await preparePhotoFile(heic, ID_PHOTO_SIZE, async () => withGps())
    expect(out.type).toBe('image/jpeg')
    const pdf = new File(['%PDF'], 'scan.pdf', { type: 'application/octet-stream' })
    await expect(preparePhotoFile(pdf, ID_PHOTO_SIZE, async () => withGps())).resolves.toBe(pdf)
  })

  it('asks for the size it was given', async () => {
    const encode = vi.fn(async () => withGps())
    await preparePhotoFile(new File(['x'], 'id.png', { type: 'image/png' }), ID_PHOTO_SIZE, encode)
    expect(encode).toHaveBeenCalledWith(expect.any(File), ID_PHOTO_SIZE)
  })

  it('says HEIC is the problem when this device cannot decode one', async () => {
    const heic = new File(['x'], 'passport.heic', { type: '' })
    const failing = async () => {
      throw new Error('decode')
    }
    await expect(preparePhotoFile(heic, ID_PHOTO_SIZE, failing)).rejects.toThrow(HEIC_UNREADABLE)
    await expect(
      preparePhotoFile(new File(['x'], 'id.jpg', { type: 'image/jpeg' }), ID_PHOTO_SIZE, failing),
    ).rejects.toBeInstanceOf(PhotoUnreadable)
  })

  it('refuses what the encoder wrote when it is not a JPEG', async () => {
    const photo = new File(['x'], 'id.jpg', { type: 'image/jpeg' })
    await expect(
      preparePhotoFile(photo, ID_PHOTO_SIZE, async () => new Blob(['not a jpeg'])),
    ).rejects.toThrow(PHOTO_UNREADABLE)
  })
})

describe('jpegName', () => {
  it('keeps the name and gives it a .jpg ending', () => {
    expect(jpegName('IMG_2041.HEIC')).toBe('IMG_2041.jpg')
    expect(jpegName('scan')).toBe('scan.jpg')
    expect(jpegName('.png')).toBe('photo.jpg')
  })
})
