import { crc32, deflateSync } from 'node:zlib'

// Tiny sample documents for the seed and the e2e fixtures: a one-page PDF and a small PNG, both
// marked as fictional, so the vault's preview and download work locally with real bytes and
// nobody mistakes them for a title document.

export const SAMPLE_CAPTION = 'Fictional sample · not a real document'

/** PDF string literal: escapes, and Latin-1 characters (· is \267) as octal. */
function pdfText(text: string): string {
  return [...text]
    .map((ch) => {
      if (ch === '(' || ch === ')' || ch === '\\') return `\\${ch}`
      const code = ch.charCodeAt(0)
      if (code < 0x80) return ch
      return code <= 0xff ? `\\${code.toString(8)}` : '?'
    })
    .join('')
}

/** A valid one-page A4 PDF with `title` and the caption, in Helvetica. */
export function samplePdf(title: string): Uint8Array {
  const content = `BT /F1 20 Tf 72 760 Td (${pdfText(title)}) Tj 0 -34 Td /F1 14 Tf (${pdfText(SAMPLE_CAPTION)}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ]
  let body = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((obj, i) => {
    offsets.push(body.length)
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`
  })
  const xref = body.length
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  // Every character is ASCII by now, so string length is the byte offset.
  return new Uint8Array(Buffer.from(body, 'latin1'))
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const typed = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typed))
  return Buffer.concat([length, typed, crc])
}

/**
 * A 240×80 grey PNG with a darker frame, the caption in its Description text chunk (drawing
 * text would need a font renderer; the vault shows the file name beside it anyway).
 */
export function samplePng(): Uint8Array {
  const width = 240
  const height = 80
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 0, 0, 0, 0], 8) // 8-bit greyscale, no interlace
  const rows: Buffer[] = []
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(width + 1) // filter byte 0, then pixels
    for (let x = 0; x < width; x++) {
      const frame = x < 4 || y < 4 || x >= width - 4 || y >= height - 4
      row[x + 1] = frame ? 0x70 : 0xe8
    }
    rows.push(row)
  }
  const text = Buffer.from(`Description\0${SAMPLE_CAPTION}`, 'latin1')
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      chunk('tEXt', text),
      chunk('IDAT', deflateSync(Buffer.concat(rows))),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  )
}

/**
 * A `width`×`height` RGB PNG: a solid band of `rgb` with a white plate in the middle, marked
 * "SPECIMEN" in its Description chunk. The seed's fictional brand logos and the logo tests.
 */
export function sampleLogoPng(
  rgb: [number, number, number],
  width = 480,
  height = 160,
): Uint8Array {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8) // 8-bit RGB, no interlace
  const rows: Buffer[] = []
  const inset = Math.floor(height / 4)
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(width * 3 + 1) // filter byte 0, then pixels
    for (let x = 0; x < width; x++) {
      const plate = y >= inset && y < height - inset && x >= inset && x < height - inset
      const [r, g, b] = plate ? [255, 255, 255] : rgb
      row.set([r, g, b], 1 + x * 3)
    }
    rows.push(row)
  }
  const text = Buffer.from(`Description\0SPECIMEN logo · ${SAMPLE_CAPTION}`, 'latin1')
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      chunk('tEXt', text),
      chunk('IDAT', deflateSync(Buffer.concat(rows))),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  )
}

// A solid-colour baseline JPEG, as a phone's canvas would write one (JFIF, no camera
// metadata): the seed's site photos and the site-photo tests. One quantisation table of ones and
// DC-only blocks keep the encoder to a few lines; the standard DC code lengths, one AC symbol (EOB).

/** Standard luminance DC code lengths (ITU T.81 K.3) for categories 0–11. */
const DC_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0]

function dcCodes(): { code: number; length: number }[] {
  const codes: { code: number; length: number }[] = []
  let code = 0
  DC_BITS.forEach((count, i) => {
    for (let n = 0; n < count; n++) codes.push({ code: code++, length: i + 1 })
    code <<= 1
  })
  return codes
}

class BitWriter {
  private bytes: number[] = []
  private current = 0
  private filled = 0
  write(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i--) {
      this.current = (this.current << 1) | ((value >> i) & 1)
      this.filled += 1
      if (this.filled === 8) this.flushByte()
    }
  }
  private flushByte(): void {
    this.bytes.push(this.current)
    // Byte stuffing: a 0xFF in the entropy data is followed by 0x00.
    if (this.current === 0xff) this.bytes.push(0)
    this.current = 0
    this.filled = 0
  }
  finish(): number[] {
    // Pad the last byte with ones.
    while (this.filled !== 0) this.write(1, 1)
    return this.bytes
  }
}

const segment = (marker: number, body: number[]): number[] => [
  0xff,
  marker,
  ((body.length + 2) >> 8) & 0xff,
  (body.length + 2) & 0xff,
  ...body,
]

/** A `width`×`height` JPEG (multiples of 8) of one colour, about 200 bytes plus 3 bits a block. */
export function sampleJpeg(rgb: [number, number, number], width = 64, height = 48): Uint8Array {
  const [r, g, b] = rgb
  const ycc = [
    0.299 * r + 0.587 * g + 0.114 * b,
    -0.168736 * r - 0.331264 * g + 0.5 * b + 128,
    0.5 * r - 0.418688 * g - 0.081312 * b + 128,
  ]
  // A flat 8×8 block's DCT is its DC term alone: 8 × (value − 128) with the JPEG scaling.
  const dc = ycc.map((v) => Math.round(8 * (Math.min(255, Math.max(0, v)) - 128)))
  const codes = dcCodes()
  const bits = new BitWriter()
  const blocks = (width / 8) * (height / 8)
  const previous = [0, 0, 0]
  for (let i = 0; i < blocks; i++) {
    for (let c = 0; c < 3; c++) {
      const diff = (dc[c] ?? 0) - (previous[c] ?? 0)
      previous[c] = dc[c] ?? 0
      const category = diff === 0 ? 0 : Math.floor(Math.log2(Math.abs(diff))) + 1
      const code = codes[category]
      if (!code) throw new Error('DC value out of range')
      bits.write(code.code, code.length)
      if (category > 0) bits.write(diff > 0 ? diff : diff + (1 << category) - 1, category)
      bits.write(0, 1) // EOB: the only AC symbol, code "0"
    }
  }
  const jfif = [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]
  const frame = [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3]
  for (const id of [1, 2, 3]) frame.push(id, 0x11, 0)
  const scan = [3, 1, 0x00, 2, 0x00, 3, 0x00, 0, 63, 0]
  return new Uint8Array([
    0xff,
    0xd8,
    ...segment(0xe0, jfif),
    ...segment(0xdb, [0, ...new Array<number>(64).fill(1)]),
    ...segment(0xc0, frame),
    ...segment(0xc4, [0x00, ...DC_BITS, ...Array.from({ length: 12 }, (_, i) => i)]),
    ...segment(0xc4, [0x10, 1, ...new Array<number>(15).fill(0), 0x00]),
    ...segment(0xda, scan),
    ...bits.finish(),
    0xff,
    0xd9,
  ])
}
