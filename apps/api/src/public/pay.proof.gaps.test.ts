import { lagosTodayIso } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { sampleJpeg, samplePng } from '@/db/sample-files'
import { env } from '@/env'
import { walkJpeg } from '@/modules/files/jpeg-segments'
import { sweepFiles } from '@/modules/files/sweep'
import { type PayWorld, payWorld } from '@/modules/finance/paystack/money/pay.test-world'
import { deleteOldProofs } from '@/modules/payments/transfer-notices/proof-retention'
import { withRollback } from '@/test/db'
import { createMember, setOverride } from '@/test/factories'

// Three ways to get paid B3b, the edges beside pay.proof.test.ts: hostile files (a program, a
// polyglot, a photo with a second picture after it, a PNG full of text), a post the browser marks
// cross-site, who may download, decision 6 (files already held stay downloadable with the flag
// off), and exactly when the 90 days run out.

const T = { timeout: 120_000 }
const DAY = 864e5

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0))
const bytesOf = (...parts: ArrayLike<number>[]) =>
  new Uint8Array(parts.flatMap((p) => Array.from(p)))
const has = (bytes: Uint8Array, text: string) => Buffer.from(bytes).includes(text, 0, 'latin1')

/** A JPEG segment: marker, length, body. */
const segment = (marker: number, body: number[]) => [
  0xff,
  marker,
  (body.length + 2) >> 8,
  (body.length + 2) & 0xff,
  ...body,
]

const u16 = (n: number) => [n >> 8, n & 0xff]
const u32 = (n: number) => [...u16(n >>> 16), ...u16(n & 0xffff)]

/** Real Exif: a big-endian TIFF whose IFD0 points at a GPS IFD holding the latitude ref. */
const EXIF_GPS = segment(0xe1, [
  ...ascii('Exif'),
  0,
  0,
  ...ascii('MM'),
  ...u16(42),
  ...u32(8),
  ...u16(1), // IFD0: one entry, GPSInfo
  ...u16(0x8825),
  ...u16(4),
  ...u32(1),
  ...u32(26),
  ...u32(0),
  ...u16(1), // GPS IFD: GPSLatitudeRef "N"
  ...u16(1),
  ...u16(2),
  ...u32(2),
  ...ascii('N'),
  0,
  0,
  0,
  ...u32(0),
])

/** SOI, the given segments, then the rest of a real picture. */
function jpegWith(...segments: number[][]): Uint8Array {
  const plain = sampleJpeg([120, 90, 60], 16, 16)
  return bytesOf([0xff, 0xd8], ...segments, plain.subarray(2))
}

function send(
  w: PayWorld,
  token: string,
  file: Uint8Array | null,
  headers: Record<string, string> = { origin: env.WEB_ORIGIN },
) {
  const form = new FormData()
  form.set('amount', '2,479,167.00')
  form.set('sentOn', lagosTodayIso())
  form.set('bankReference', '')
  if (file) form.set('proof', new Blob([file]), 'receipt.jpg')
  return w.app.request(`/pay/${token}/sent`, { method: 'POST', headers, body: form })
}

type Notice = { id: string; file_id: string | null; status: string }
const notices = async (w: PayWorld) =>
  (
    await w.db.execute<Notice>(sql`select id, file_id, status::text as status from transfer_notices
      where organization_id = ${w.org.id} order by created_at, id`)
  ).rows

async function world(tx: DbOrTx) {
  const w = await payWorld(tx, { page: true })
  const token = await w.tokenOf()
  return { w, token }
}

/** One notice with a photo attached, and Finance's calls. */
async function withFile(tx: DbOrTx) {
  const { w, token } = await world(tx)
  expect((await send(w, token, jpegWith(EXIF_GPS))).status).toBe(303)
  const [n] = await notices(w)
  if (!n?.file_id) throw new Error('no notice with a file')
  const api = (user = w.tunde.user) => w.client(user).client.payments
  return { w, token, n: { id: n.id, fileId: n.file_id }, api }
}

async function stored(w: PayWorld) {
  const keys = w.storage.keysUnder('review/')
  expect(keys).toHaveLength(1)
  const key = keys[0] ?? ''
  const size = (await w.storage.head(key))?.sizeBytes ?? 0
  return w.storage.readRange(key, 0, size - 1)
}

describe('hostile and awkward files', T, () => {
  it('refuses a Windows program named .jpg, storing nothing', () =>
    withRollback(async (tx) => {
      const { w, token } = await world(tx)
      const exe = new Uint8Array(512)
      exe.set(ascii('MZ'))
      const res = await send(w, token, exe)
      expect(res.status).toBe(422)
      expect(await notices(w)).toEqual([])
      expect(w.storage.keysUnder('review/')).toEqual([])
    }))

  it('a PDF header inside a JPEG is stored as the picture only', () =>
    withRollback(async (tx) => {
      const { w, token } = await world(tx)
      const polyglot = bytesOf(jpegWith(segment(0xfe, ascii('%PDF-1.7 /JavaScript'))))
      expect((await send(w, token, polyglot)).status).toBe(303)
      expect(has(await stored(w), '%PDF')).toBe(false)
      const r = await tx.execute<{ content_type: string }>(sql`select content_type from files
        where organization_id = ${w.org.id} and purpose::text = 'transfer_proof'`)
      expect(r.rows).toEqual([{ content_type: 'image/jpeg' }])
    }))

  it('no Exif or GPS is left, in the photo or in a second picture appended after it', () =>
    withRollback(async (tx) => {
      const { w, token } = await world(tx)
      const xmp = segment(0xe1, ascii('http://ns.adobe.com/xap/1.0/\0<x:GPSLatitude/>'))
      const motion = bytesOf(jpegWith(EXIF_GPS, xmp), jpegWith(EXIF_GPS))
      expect((await send(w, token, motion)).status).toBe(303)
      const kept = await stored(w)
      expect(has(kept, 'Exif')).toBe(false)
      expect(has(kept, 'GPS')).toBe(false)
      const walk = walkJpeg(kept)
      if (!walk.ok) throw new Error('the stored JPEG does not walk clean')
      expect(walk.segments.filter((s) => s.marker === 0xe1)).toEqual([])
    }))

  it('a PNG loses every text, Exif and time chunk and whatever follows its end', () =>
    withRollback(async (tx) => {
      const { w, token } = await world(tx)
      const png = Buffer.from(samplePng())
      // CRCs aren't checked by the cleaner; the added chunks are dropped whole.
      const chunk = (type: string) => bytesOf(u32(9), ascii(type), ascii('SECRETGPS'), [0, 0, 0, 0])
      const afterHeader = 8 + 25
      const dirty = bytesOf(
        png.subarray(0, afterHeader),
        ...['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME'].map(chunk),
        png.subarray(afterHeader),
        ascii('SECRETGPS trailer'),
      )
      expect((await send(w, token, dirty)).status).toBe(303)
      const kept = await stored(w)
      for (const word of ['SECRETGPS', 'tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME', 'Description']) {
        expect(has(kept, word)).toBe(false)
      }
      expect(has(kept, 'IHDR') && has(kept, 'IDAT') && has(kept, 'IEND')).toBe(true)
    }))

  it('refuses a post the browser marks cross-site, with no Origin', () =>
    withRollback(async (tx) => {
      const { w, token } = await world(tx)
      const res = await send(w, token, jpegWith(), { 'sec-fetch-site': 'cross-site' })
      expect(res.status).toBe(403)
      expect(await notices(w)).toEqual([])
      expect(w.storage.keysUnder('review/')).toEqual([])
    }))
})

describe('who may download', T, () => {
  it('a member limited to another company or to projects gets NOT_FOUND; a role with no finance is refused; none is audited', () =>
    withRollback(async (tx) => {
      const { w, n, api } = await withFile(tx)
      const park = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const site = await createMember(tx, w.org, { role: 'finance', projectIds: [w.vg.id] })
      const legal = await createMember(tx, w.org, { role: 'land_legal' })
      for (const m of [park, site]) {
        await expect(api(m.user).transferProof({ id: n.id })).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
      }
      await expect(api(legal.user).transferProof({ id: n.id })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      const r = await tx.execute<{ n: number }>(sql`select count(*)::int as n from audit_events
        where organization_id = ${w.org.id}
          and action = 'finance.transfer_notice.proof_downloaded'`)
      expect(r.rows[0]?.n).toBe(0)
    }))

  it('decision 6: with finance.transfer_proof off, a file already held still downloads, audited', () =>
    withRollback(async (tx) => {
      const { w, n, api } = await withFile(tx)
      await setOverride(tx, w.org, {
        kind: 'release',
        key: 'finance.transfer_proof',
        enabled: false,
      })
      await expect(api().transferProof({ id: n.id })).resolves.toMatchObject({})
      const r = await tx.execute<{ n: number }>(sql`select count(*)::int as n from audit_events
        where organization_id = ${w.org.id} and target_id = ${n.id}
          and action = 'finance.transfer_notice.proof_downloaded'`)
      expect(r.rows[0]?.n).toBe(1)
    }))
})

describe('the 90 days', T, () => {
  const NOW = new Date('2027-03-01T12:00:00.000Z')

  async function closedAt(tx: DbOrTx, id: string, at: Date) {
    await tx.execute(sql`set local session_replication_role = replica`)
    await tx.execute(
      sql`update transfer_notices set closed_at = ${at.toISOString()}::timestamptz where id = ${id}`,
    )
    await tx.execute(sql`set local session_replication_role = origin`)
  }

  /** Another suite's old notices would count too, so look at this one. */
  const fileOf = async (w: PayWorld, id: string) =>
    (await notices(w)).find((n) => n.id === id)?.file_id

  it('kept at exactly 90 days, gone a second later, for a notice marked not in the bank too', () =>
    withRollback(async (tx) => {
      const { w, n, api } = await withFile(tx)
      await api().closeTransferNotice({ id: n.id, reason: 'not_in_account' })
      await closedAt(tx, n.id, new Date(NOW.getTime() - 90 * DAY))
      await deleteOldProofs(tx, NOW)
      expect(await fileOf(w, n.id)).toBe(n.fileId)
      await closedAt(tx, n.id, new Date(NOW.getTime() - 90 * DAY - 1000))
      await deleteOldProofs(tx, NOW)
      expect(await fileOf(w, n.id)).toBeNull()
      await sweepFiles(tx, w.storage, NOW)
      expect(w.storage.keysUnder('review/')).toEqual([])
    }))

  it('a reversal that reopens the notice keeps its file however long ago it closed', () =>
    withRollback(async (tx) => {
      const { w, n } = await withFile(tx)
      const input = await w.input(w.adaezeSale, '2479167.00', { email: false })
      const { receipt } = await w.client(w.tunde.user).client.finance.receipts.record(input)
      await closedAt(tx, n.id, new Date(NOW.getTime() - 200 * DAY))
      const asked = await w.client(w.tunde.user).client.finance.receipts.reverse({
        id: receipt.id,
        reason: 'wrong_amount',
        note: 'Typed the wrong figure',
      })
      if (asked.status === 'pending') {
        await w.client(w.aisha.user).client.approvals.decide({
          requestId: asked.requestId,
          decision: 'approve',
        })
      }
      await deleteOldProofs(tx, NOW)
      expect(await notices(w)).toEqual([{ id: n.id, file_id: n.fileId, status: 'waiting' }])
    }))

  it("a file can't be added to a closed notice: the same press again makes a new notice", () =>
    withRollback(async (tx) => {
      const { w, token } = await world(tx)
      await send(w, token, null)
      const [first] = await notices(w)
      if (!first) throw new Error('no notice')
      const payments = w.client(w.tunde.user).client.payments
      await payments.closeTransferNotice({ id: first.id, reason: 'not_in_account' })
      expect((await send(w, token, jpegWith())).status).toBe(303)
      const [closed, fresh] = await notices(w)
      expect(closed).toEqual({ id: first.id, file_id: null, status: 'not_seen' })
      expect(fresh).toMatchObject({ status: 'waiting', file_id: expect.any(String) })
      const refused = async (q: SQL) => {
        try {
          await tx.transaction((s) => s.execute(q))
          return null
        } catch (error) {
          return (error as { cause?: { constraint?: string } }).cause?.constraint
        }
      }
      expect(
        await refused(
          sql`update transfer_notices set file_id = ${fresh?.file_id} where id = ${first.id}`,
        ),
      ).toBe('transfer_notices_flow')
    }))
})
