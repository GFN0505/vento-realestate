import { APPLICATION_PAGE_WORDS as P } from '@vento/shared'

// The submit (design §2 "Submit, progress and failure"): one multipart POST with the held photos,
// through XHR for its upload progress. The server answers JSON to this script and HTML to a
// browser without it.

export type SendAnswer =
  | { status: 'submitted'; title: string; html: string }
  | { status: 'invalid'; errors: Record<string, string> }
  /** `html` is the used-link page's body, drawn by the server. */
  | { status: 'gone'; message: string; title: string; html: string }
  | { status: 'limited' | 'too_big' | 'error' | 'network'; message: string }

const STILL_SENDING_MS = 20_000
const TIMEOUT_MS = 180_000

/** What the server's answer means to the page. Exported for its tests. */
export function answerOf(xhr: Pick<XMLHttpRequest, 'status' | 'responseText'>): SendAnswer {
  let body: Record<string, unknown> = {}
  try {
    body = JSON.parse(xhr.responseText) as Record<string, unknown>
  } catch {
    // A proxy's own error page: treated as a fault on our side.
  }
  const status = body.status
  if (xhr.status === 200 && status === 'submitted') {
    return { status, title: String(body.title ?? ''), html: String(body.html ?? '') }
  }
  if (xhr.status === 422 && status === 'invalid') {
    return { status, errors: (body.errors ?? {}) as Record<string, string> }
  }
  if (xhr.status === 422 && status === 'error' && typeof body.message === 'string') {
    // The body came through broken (a repeated field): the server's own words, not a field error.
    return { status: 'error', message: body.message }
  }
  if (xhr.status === 404) {
    return {
      status: 'gone',
      message: String(body.message ?? ''),
      title: String(body.title ?? ''),
      html: String(body.html ?? ''),
    }
  }
  // The server stopped waiting for a slow upload: the same as a dropped connection, try again.
  if (xhr.status === 408) return { status: 'network', message: P.sendFailed }
  if (xhr.status === 429) return { status: 'limited', message: P.tooMany }
  if (xhr.status === 413) return { status: 'too_big', message: P.tooBig }
  return { status: 'error', message: P.serverFault }
}

export function send(
  url: string,
  body: FormData,
  hooks: { progress(percent: number): void; slow(): void },
): Promise<SendAnswer> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest()
    let slow = window.setTimeout(hooks.slow, STILL_SENDING_MS)
    const done = (answer: SendAnswer) => {
      window.clearTimeout(slow)
      resolve(answer)
    }
    xhr.upload.addEventListener('progress', (e) => {
      if (!e.lengthComputable) return
      window.clearTimeout(slow)
      slow = window.setTimeout(hooks.slow, STILL_SENDING_MS)
      hooks.progress(Math.min(99, Math.floor((e.loaded / e.total) * 100)))
    })
    xhr.addEventListener('load', () => done(answerOf(xhr)))
    const failed = () => done({ status: 'network', message: P.sendFailed })
    xhr.addEventListener('error', failed)
    xhr.addEventListener('timeout', failed)
    xhr.open('POST', url)
    xhr.timeout = TIMEOUT_MS
    xhr.setRequestHeader('Accept', 'application/json')
    xhr.send(body)
  })
}
