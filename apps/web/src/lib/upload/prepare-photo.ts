import { cleanJpeg } from './jpeg-clean'
import { encodeOne, type PhotoSize } from './resize-photo'

// A photo picked for a document upload (a buyer's ID, owner answer 12), made ready on this
// device before a byte leaves it: decoded, turned upright and written again as a JPEG with no
// camera metadata, so a buyer's home location never reaches storage. HEIC, PNG and WebP become
// JPEGs where the browser can decode them. PDFs and anything else pass through unchanged (the
// upload's own checks then say what's allowed).

export const PHOTO_UNREADABLE =
  "This photo couldn't be read. Take it again with the camera, or pick a JPG."
export const HEIC_UNREADABLE =
  "This device can't convert HEIC photos. Take the photo with the camera, or pick a JPG."

/** The photo can't be used; its message says why. */
export class PhotoUnreadable extends Error {}

const IMAGE_NAME = /\.(jpe?g|png|webp|heic|heif)$/i
const HEIC = /\.(heic|heif)$/i

/** A type that says nothing: some systems give HEIC no type, or a generic one. */
const untyped = (type: string) => type === '' || type === 'application/octet-stream'

/** A photo by its type or, when the browser doesn't say (HEIC on some systems), its name. */
export function isPhoto(file: File): boolean {
  return file.type.startsWith('image/') || (untyped(file.type) && IMAGE_NAME.test(file.name))
}

/** "IMG_2041.HEIC" → "IMG_2041.jpg". */
export function jpegName(name: string): string {
  const base = name.replace(/\.[^./\\]+$/, '')
  return `${base || 'photo'}.jpg`
}

type Encode = (file: Blob, size: PhotoSize) => Promise<Blob>

export async function preparePhotoFile(
  file: File,
  size: PhotoSize,
  encode: Encode = encodeOne,
): Promise<File> {
  if (!isPhoto(file)) return file
  const heic = HEIC.test(file.name) || /hei[cf]/i.test(file.type)
  let encoded: Blob
  try {
    encoded = await encode(file, size)
  } catch {
    throw new PhotoUnreadable(heic ? HEIC_UNREADABLE : PHOTO_UNREADABLE)
  }
  const bytes = cleanJpeg(new Uint8Array(await encoded.arrayBuffer()))
  if (!bytes) throw new PhotoUnreadable(PHOTO_UNREADABLE)
  return new File([bytes as Uint8Array<ArrayBuffer>], jpegName(file.name), {
    type: 'image/jpeg',
    lastModified: file.lastModified,
  })
}
