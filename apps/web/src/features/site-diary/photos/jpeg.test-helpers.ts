// Test helpers: small JPEG byte sequences with chosen segments, and a TIFF (Exif) block written
// either way round, as an Android camera (little-endian) or an iPhone (big-endian) would.

type Tag = { tag: number; type: 2 | 5; value: string | number[] }

function tiff(little: boolean, ifd0: Tag[], exif: Tag[], gps: Tag[]): Uint8Array {
  const out: number[] = []
  const b32 = (v: number) =>
    little
      ? [v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24]
      : [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255]
  const u16 = (v: number) => (little ? out.push(v & 255, v >> 8) : out.push(v >> 8, v & 255))
  const u32 = (v: number) => out.push(...b32(v))
  const set32 = (at: number, v: number) => out.splice(at, 4, ...b32(v))
  out.push(...(little ? [0x49, 0x49] : [0x4d, 0x4d]))
  u16(42)
  u32(8)
  const pointers: Record<string, number> = {}
  const writeIfd = (tags: Tag[], links: { tag: number; key: string }[]) => {
    const all = [...tags, ...links.map((l) => ({ tag: l.tag, type: 4 as const, value: [0] }))]
    u16(all.length)
    const deferred: { at: number; bytes: number[] }[] = []
    for (const t of all) {
      u16(t.tag)
      u16(t.type)
      if (t.type === 4) {
        u32(1)
        pointers[(links.find((l) => l.tag === t.tag) as { key: string }).key] = out.length
        u32(0)
        continue
      }
      const bytes =
        t.type === 2
          ? [...(t.value as string)].map((c) => c.charCodeAt(0)).concat(0)
          : (t.value as number[]).flatMap((n) => [...b32(Math.round(n * 1000)), ...b32(1000)])
      u32(t.type === 2 ? bytes.length : bytes.length / 8)
      if (bytes.length <= 4) {
        out.push(...bytes, ...Array(4 - bytes.length).fill(0))
      } else {
        deferred.push({ at: out.length, bytes })
        u32(0)
      }
    }
    u32(0)
    for (const d of deferred) {
      set32(d.at, out.length)
      out.push(...d.bytes)
    }
  }
  const links = [
    ...(exif.length ? [{ tag: 0x8769, key: 'exif' }] : []),
    ...(gps.length ? [{ tag: 0x8825, key: 'gps' }] : []),
  ]
  writeIfd(ifd0, links)
  if (exif.length) {
    set32(pointers.exif as number, out.length)
    writeIfd(exif, [])
  }
  if (gps.length) {
    set32(pointers.gps as number, out.length)
    writeIfd(gps, [])
  }
  return new Uint8Array(out)
}

export function exifSegment(
  little: boolean,
  facts: {
    date?: string
    offset?: string
    lat?: [number, number, number, string]
    lng?: [number, number, number, string]
  },
): Uint8Array {
  const exif: Tag[] = []
  if (facts.date) exif.push({ tag: 0x9003, type: 2, value: facts.date })
  if (facts.offset) exif.push({ tag: 0x9011, type: 2, value: facts.offset })
  const gps: Tag[] = []
  if (facts.lat) {
    gps.push({ tag: 1, type: 2, value: facts.lat[3] })
    gps.push({ tag: 2, type: 5, value: facts.lat.slice(0, 3) as number[] })
  }
  if (facts.lng) {
    gps.push({ tag: 3, type: 2, value: facts.lng[3] })
    gps.push({ tag: 4, type: 5, value: facts.lng.slice(0, 3) as number[] })
  }
  const body = tiff(little, [{ tag: 0x010f, type: 2, value: 'Camera' }], exif, gps)
  return segment(0xe1, [...'Exif'].map((c) => c.charCodeAt(0)).concat(0, 0, ...body))
}

export function segment(marker: number, payload: number[] | Uint8Array): Uint8Array {
  const length = payload.length + 2
  return new Uint8Array([0xff, marker, length >> 8, length & 255, ...payload])
}

/** SOI, the given segments, one tiny scan, EOI, then any trailing bytes. */
export function jpeg(segments: Uint8Array[], trailing: number[] = []): Uint8Array {
  const sos = segment(0xda, [1, 1, 0, 0, 63, 0])
  const parts = [
    new Uint8Array([0xff, 0xd8]),
    ...segments,
    sos,
    new Uint8Array([0x12, 0x34, 0xff, 0x00, 0x56]),
    new Uint8Array([0xff, 0xd9, ...trailing]),
  ]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export const JFIF = segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])
