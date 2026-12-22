import { inflateSync } from 'node:zlib'

/**
 * The words in a PDF's real bytes, as a reader would see them: each page's text decoded through
 * its font's ToUnicode map (react-pdf writes glyph ids, never plain words), and the document's
 * metadata strings (title, author, creator). For checking what a buyer actually receives, beside
 * `pdfText`, which reads the element tree before rendering. Handles react-pdf's output only:
 * PDF 1.3, no object streams, Flate or plain streams, Identity-H fonts with bfrange/bfchar maps.
 */
export function pdfBytesText(bytes: Uint8Array): { text: string; metadata: string } {
  const raw = Buffer.from(bytes).toString('latin1')
  const objects = new Map<string, { dict: string; stream: Buffer | null }>()
  for (const m of raw.matchAll(/(\d+) 0 obj([\s\S]*?)endobj/g)) {
    const [, id = '', body = ''] = m
    const at = body.indexOf('stream\n')
    if (at < 0) {
      objects.set(id, { dict: body, stream: null })
      continue
    }
    const dict = body.slice(0, at)
    const data = Buffer.from(body.slice(at + 7, body.lastIndexOf('\nendstream')), 'latin1')
    objects.set(id, { dict, stream: dict.includes('/FlateDecode') ? inflateSync(data) : data })
  }
  const cmaps = new Map<string, Map<string, string>>()
  for (const [id, o] of objects) {
    const ref = /\/Type \/Font[\s\S]*\/ToUnicode (\d+) 0 R/.exec(o.dict)?.[1]
    const stream = ref ? objects.get(ref)?.stream : null
    if (stream) cmaps.set(id, cmapOf(stream.toString('latin1')))
  }
  const fontByName = new Map<string, string>()
  for (const o of objects.values()) {
    for (const m of o.dict.matchAll(/\/(F\d+) (\d+) 0 R/g)) fontByName.set(m[1] ?? '', m[2] ?? '')
  }
  const lines: string[] = []
  for (const o of objects.values()) {
    const content = o.stream?.toString('latin1')
    if (!content?.includes(' Tf')) continue
    let map: Map<string, string> | undefined
    let line = ''
    for (const t of content.matchAll(/\/(F\d+) [\d.]+ Tf|<([0-9a-fA-F]+)>|\b(ET)\b/g)) {
      if (t[1]) map = cmaps.get(fontByName.get(t[1]) ?? '')
      else if (t[2]) {
        for (let i = 0; i + 4 <= t[2].length; i += 4) {
          line += map?.get(t[2].slice(i, i + 4).toLowerCase()) ?? ''
        }
      } else if (t[3]) {
        lines.push(line)
        line = ''
      }
    }
  }
  const metadata = [...objects.values()]
    .filter((o) => o.stream === null)
    .flatMap((o) => [...o.dict.matchAll(/^\s*\(([\s\S]*)\)\s*$/g)].map((m) => m[1] ?? ''))
  return { text: lines.join('\n'), metadata: metadata.join('\n') }
}

/** A ToUnicode CMap's code → text, from its bfchar and bfrange entries (hex, 4 digits). */
function cmapOf(source: string): Map<string, string> {
  const map = new Map<string, string>()
  const utf16 = (hex: string) =>
    String.fromCharCode(...(hex.match(/.{4}/g) ?? []).map((h) => Number.parseInt(h, 16)))
  for (const block of source.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of (block[1] ?? '').matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      map.set((m[1] ?? '').toLowerCase(), utf16(m[2] ?? ''))
    }
  }
  for (const block of source.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const entries = (block[1] ?? '').matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(\[[^\]]*\]|<[0-9a-fA-F]+>)/g,
    )
    for (const m of entries) {
      const from = Number.parseInt(m[1] ?? '0', 16)
      const to = Number.parseInt(m[2] ?? '0', 16)
      const target = m[3] ?? ''
      const list = target.startsWith('[') ? [...target.matchAll(/<([0-9a-fA-F]+)>/g)] : null
      const start = list ? 0 : Number.parseInt(target.slice(1, -1), 16)
      for (let code = from; code <= to; code += 1) {
        const key = code.toString(16).padStart(4, '0')
        const value = list
          ? utf16(list[code - from]?.[1] ?? '')
          : String.fromCharCode(start + code - from)
        map.set(key, value)
      }
    }
  }
  return map
}
