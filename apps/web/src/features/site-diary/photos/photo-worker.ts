import { encodePhoto } from '@/lib/upload/resize-photo'

// Compression off the main thread, so taps stay instant while photos are prepared (INP).
type Request = { id: number; file: Blob }

self.onmessage = async (event: MessageEvent<Request>) => {
  const { id, file } = event.data
  try {
    const encoded = await encodePhoto(file)
    self.postMessage({ id, ok: true, encoded })
  } catch {
    self.postMessage({ id, ok: false })
  }
}
