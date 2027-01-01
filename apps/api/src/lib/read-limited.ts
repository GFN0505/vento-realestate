/** A request body read under a size cap and a deadline, or why it couldn't be. */
export type LimitedBody =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: 'too_big' | 'timeout' }

/**
 * Reads a request body whole, refusing it past `maxBytes` (declared or counted, so a chunked body
 * is stopped mid-stream) and dropping it once `deadlineMs` has passed since the read began. Hono's
 * bodyLimit reads a chunked body to its end with no deadline, so a phone that sends a few bytes a
 * minute would hold a submit slot for as long as it liked (security review).
 */
/**
 * A minimum speed (security review S-M1 of B3b): fewer than `minBytes` in any `windowMs` drops
 * the sender, so a slow phone on a real upload gets its time and a trickle doesn't.
 */
export type MinimumSpeed = { minBytes: number; windowMs: number }

export async function readLimited(
  request: Request,
  maxBytes: number,
  deadlineMs: number,
  speed?: MinimumSpeed,
): Promise<LimitedBody> {
  const declared = request.headers.get('content-length')
  if (declared !== null && Number(declared) > maxBytes) return { ok: false, reason: 'too_big' }
  if (!request.body) return { ok: true, bytes: new Uint8Array(0) }
  const reader = request.body.getReader()
  const stop = () => {
    reader.cancel().catch(() => {
      // The sender is gone already.
    })
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  let pace: ReturnType<typeof setInterval> | undefined
  const chunks: Uint8Array[] = []
  let size = 0
  const deadline = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), deadlineMs)
    if (!speed) return
    let seen = 0
    pace = setInterval(() => {
      if (size - seen < speed.minBytes) resolve('timeout')
      seen = size
    }, speed.windowMs)
  })
  try {
    for (;;) {
      const next = await Promise.race([reader.read(), deadline])
      if (next === 'timeout') {
        stop()
        return { ok: false, reason: 'timeout' }
      }
      if (next.done) break
      size += next.value.byteLength
      if (size > maxBytes) {
        stop()
        return { ok: false, reason: 'too_big' }
      }
      chunks.push(next.value)
    }
  } finally {
    clearTimeout(timer)
    clearInterval(pace)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.byteLength
  }
  return { ok: true, bytes }
}
