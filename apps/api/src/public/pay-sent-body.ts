// The body of "I've sent it" (B3a, B3b): the plain form (urlencoded), or, with the file field
// (`finance.transfer_proof`), multipart with at most one file named `proof`. A repeated field or
// a file under another name is malformed; an empty file part is a file input left empty.

const FIELDS = ['amount', 'sentOn', 'bankReference', 'shown'] as const

export type SentBody =
  | { ok: true; field: (name: (typeof FIELDS)[number]) => string; file: Uint8Array | null }
  | { ok: false }

export const isMultipart = (contentType: string | undefined): boolean =>
  (contentType ?? '').toLowerCase().startsWith('multipart/form-data')

export async function readSentBody(request: Request, bytes: Uint8Array): Promise<SentBody> {
  const type = request.headers.get('content-type') ?? ''
  if (!isMultipart(type)) {
    const form = new URLSearchParams(new TextDecoder().decode(bytes))
    return { ok: true, field: (name) => form.get(name) ?? '', file: null }
  }
  let data: FormData
  try {
    data = await new Request('http://pay.local/sent', {
      method: 'POST',
      headers: { 'content-type': type },
      body: bytes,
    }).formData()
  } catch {
    return { ok: false }
  }
  const fields = new Map<string, string>()
  let file: Uint8Array | null = null
  const seen = new Set<string>()
  for (const [name, value] of data.entries()) {
    if (seen.has(name)) return { ok: false }
    seen.add(name)
    if (typeof value === 'string') {
      if (name !== 'proof') fields.set(name, value)
      continue
    }
    if (name !== 'proof') return { ok: false }
    file = value.size > 0 ? new Uint8Array(await value.arrayBuffer()) : null
  }
  return { ok: true, field: (name) => fields.get(name) ?? '', file }
}
