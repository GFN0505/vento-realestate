import { lagosTodayIso, TRANSFER_NOTICE_WORDS as T } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { sampleJpeg, samplePdf, samplePng } from '@/db/sample-files'
import { env } from '@/env'
import { sweepFiles } from '@/modules/files/sweep'
import { type PayWorld, payWorld } from '@/modules/finance/paystack/money/pay.test-world'
import { deleteOldProofs } from '@/modules/payments/transfer-notices/proof-retention'
import { createProofSlots, type ProofSlots } from '@/public/pay-proof-slots'
import { withRollback } from '@/test/db'
import { createMember, createOrganization, createReadyFile, setOverride } from '@/test/factories'
import { clientAs } from '@/test/router-client'

// Three ways to get paid B3b (plan §4 "The file", §11 B3 tests): one optional file on "I've sent
// it", behind `finance.transfer_proof`. Checked by its bytes (a JPEG, PNG or PDF, 5 MB), photo
// metadata removed, held in review/, downloaded only (5 minutes, audited), deleted 90 days after
// the notice closes. The application form's guards: other sites refused, one upload in flight
// per link, slow senders dropped. Dates are relative to now, so the tests pass any day.

const T120 = { timeout: 120_000 }
const MIB = 1024 * 1024
const esc = (s: string) => s.replaceAll("'", '&#39;')

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0))
const GPS = ascii('GPS 6.4698N 3.5852E Lekki')
/** A phone photo: Exif with a location right after SOI. */
function photoWithGps(): Uint8Array {
  const jpeg = sampleJpeg([120, 90, 60], 16, 16)
  const body = [...ascii('Exif'), 0, 0, ...GPS]
  const segment = [0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body]
  return new Uint8Array([0xff, 0xd8, ...segment, ...jpeg.subarray(2)])
}
const contains = (bytes: Uint8Array, needle: number[]) =>
  bytes.some((_, i) => needle.every((b, j) => bytes[i + j] === b))

type Send = {
  file?: { bytes: Uint8Array; name?: string; type?: string }
  amount?: string
  origin?: string | null
}

function send(w: PayWorld, token: string, s: Send = {}) {
  const form = new FormData()
  form.set('amount', s.amount ?? '2,479,167.00')
  form.set('sentOn', lagosTodayIso())
  form.set('bankReference', '')
  if (s.file) {
    const blob = new Blob([s.file.bytes], { type: s.file.type ?? 'image/jpeg' })
    form.set('proof', blob, s.file.name ?? 'receipt.jpg')
  }
  const origin = s.origin === undefined ? env.WEB_ORIGIN : s.origin
  return w.app.request(`/pay/${token}/sent`, {
    method: 'POST',
    headers: { ...(origin && { origin }) },
    body: form,
  })
}

const noticeFiles = async (w: PayWorld) =>
  (
    await w.db.execute<{ file_id: string | null; status: string }>(sql`select file_id,
      status::text as status from transfer_notices where organization_id = ${w.org.id}
      order by created_at, id`)
  ).rows

const fileRow = async (w: PayWorld, id: string) =>
  (
    await w.db.execute<{
      purpose: string
      status: string
      object_key: string
      uploaded_by_user_id: string | null
      content_type: string
      original_name: string
    }>(sql`select purpose::text as purpose, status::text as status, object_key,
      uploaded_by_user_id, content_type, original_name from files where id = ${id}`)
  ).rows[0]

/** The object's bytes under review/ (the memory bucket's). */
async function stored(w: PayWorld, key: string) {
  const size = (await w.storage.head(key))?.sizeBytes ?? 0
  return w.storage.readRange(key, 0, size - 1)
}

const proofOff = (w: PayWorld) =>
  setOverride(w.db, w.org, { kind: 'release', key: 'finance.transfer_proof', enabled: false })

async function replica(tx: DbOrTx, q: SQL) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(q)
  await tx.execute(sql`set local session_replication_role = origin`)
}

const page = (tx: DbOrTx, o: Parameters<typeof payWorld>[1] = {}) =>
  payWorld(tx, { page: true, ...o })

describe('the file field', T120, () => {
  it('with the flag: a multipart form with one optional file; without: none at all', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const on = await (await w.app.request(`/pay/${token}`)).text()
      expect(on).toContain('enctype="multipart/form-data"')
      expect(on).toContain('<input id="sent-proof" name="proof" type="file"')
      expect(on).toContain(esc(T.keptWithProof('Victoria Gardens Dev. Ltd')))
      await proofOff(w)
      const off = await (await w.app.request(`/pay/${token}`)).text()
      expect(off).not.toContain('multipart/form-data')
      expect(off).not.toContain('name="proof"')
      expect(off).toContain(esc(T.kept('Victoria Gardens Dev. Ltd')))
    }))

  it('flag off: a file sent anyway is refused and nothing is stored', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      await proofOff(w)
      const res = await send(w, token, { file: { bytes: photoWithGps() } })
      expect(res.status).toBe(403)
      expect(await res.text()).toContain(esc(T.proofOff))
      expect(await noticeFiles(w)).toEqual([])
      expect(w.storage.keysUnder('review/')).toEqual([])
    }))
})

describe('the server switch (security review S-M3)', T120, () => {
  it('TRANSFER_PROOF_UPLOADS off: no field and a file refused, whatever the flag says', () =>
    withRollback(async (tx) => {
      const w = await page(tx, { proofUploads: false })
      const token = await w.tokenOf()
      const html = await (await w.app.request(`/pay/${token}`)).text()
      expect(html).not.toContain('name="proof"')
      expect(html).not.toContain('multipart/form-data')
      const res = await send(w, token, { file: { bytes: photoWithGps() } })
      expect(res.status).toBe(403)
      expect(await noticeFiles(w)).toEqual([])
      expect(w.storage.keysUnder('review/')).toEqual([])
    }))

  it('a file sent where none are taken gets the plain 4 KB limit: 1 MB is refused unread', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      await proofOff(w)
      const big = new Uint8Array(MIB).fill(0x20)
      big.set(samplePdf('x'))
      const res = await send(w, token, { file: { bytes: big, type: 'application/pdf' } })
      expect(res.status).toBe(403)
      expect(await res.text()).toContain(esc(T.proofOff))
      expect(await noticeFiles(w)).toEqual([])
    }))

  it('an unknown link is the neutral 404 before anything is read', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const res = await send(w, 'A'.repeat(43), { file: { bytes: photoWithGps() } })
      expect(res.status).toBe(404)
      expect(w.storage.keysUnder('review/')).toEqual([])
    }))
})

describe('attaching the bank receipt', T120, () => {
  it('stores a photo in review/ without its location, with no uploader, on the notice', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const res = await send(w, token, { file: { bytes: photoWithGps(), name: 'adaeze-gtb.jpg' } })
      expect(res.status).toBe(303)
      const [n] = await noticeFiles(w)
      if (!n?.file_id) throw new Error('no file on the notice')
      const f = await fileRow(w, n.file_id)
      expect(f).toEqual({
        purpose: 'transfer_proof',
        status: 'ready',
        object_key: `review/org/${w.org.id}/${n.file_id}`,
        uploaded_by_user_id: null,
        content_type: 'image/jpeg',
        original_name: 'Bank receipt.jpg',
      })
      const bytes = await stored(w, `review/org/${w.org.id}/${n.file_id}`)
      expect(contains(bytes, GPS)).toBe(false)
    }))

  it('a PNG loses its text chunks; a PDF is kept as sent', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      await send(w, token, { file: { bytes: samplePng(), name: 'r.png', type: 'image/png' } })
      const pdf = samplePdf('Transfer receipt')
      await send(w, token, {
        amount: '1000',
        file: { bytes: pdf, name: 'r.pdf', type: 'application/pdf' },
      })
      const [png, doc] = await noticeFiles(w)
      const pngBytes = await stored(w, `review/org/${w.org.id}/${png?.file_id}`)
      expect(contains(pngBytes, ascii('Description'))).toBe(false)
      expect(await stored(w, `review/org/${w.org.id}/${doc?.file_id}`)).toEqual(pdf)
    }))

  it('refuses another kind under a right name, with nothing stored and no notice', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const html = new TextEncoder().encode('<html><script>alert(1)</script></html>')
      const res = await send(w, token, { file: { bytes: html, name: 'receipt.jpg' } })
      expect(res.status).toBe(422)
      expect(await res.text()).toContain(T.proofKind)
      expect(await noticeFiles(w)).toEqual([])
      expect(w.storage.keysUnder('review/')).toEqual([])
    }))

  it('takes 5 MB exactly and refuses 5 MB and one byte', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const pdf = samplePdf('Transfer receipt')
      const exactly = new Uint8Array(5 * MIB).fill(0x20)
      exactly.set(pdf)
      const over = new Uint8Array(5 * MIB + 1).fill(0x20)
      over.set(pdf)
      const big = await send(w, token, {
        file: { bytes: over, name: 'r.pdf', type: 'application/pdf' },
      })
      expect(big.status).toBe(422)
      expect(await big.text()).toContain(T.proofTooBig)
      expect(await noticeFiles(w)).toEqual([])
      const ok = await send(w, token, {
        file: { bytes: exactly, name: 'r.pdf', type: 'application/pdf' },
      })
      expect(ok.status).toBe(303)
      expect((await noticeFiles(w))[0]?.file_id).toBeTruthy()
    }))

  it('the same press again adds a file to the waiting notice, and keeps the first after that', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      expect((await send(w, token)).status).toBe(303)
      expect((await noticeFiles(w))[0]?.file_id).toBeNull()
      expect((await send(w, token, { file: { bytes: photoWithGps() } })).status).toBe(303)
      const first = (await noticeFiles(w))[0]?.file_id
      expect(first).toBeTruthy()
      const again = await send(w, token, {
        file: { bytes: samplePdf('x'), type: 'application/pdf' },
      })
      expect(again.headers.get('location')).toBe(`/pay/${token}?sent=1&file=kept#sent-status`)
      expect(await noticeFiles(w)).toEqual([{ file_id: first, status: 'waiting' }])
      // The second file's object went with the refusal: one object under review/.
      expect(w.storage.keysUnder('review/')).toHaveLength(1)
      const html = await (await w.app.request(`/pay/${token}?sent=1&file=kept`)).text()
      expect(html).toContain(T.proofKeptFirst)
    }))

  it("refuses another site's post", () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const res = await send(w, token, {
        file: { bytes: photoWithGps() },
        origin: 'https://evil.example',
      })
      expect(res.status).toBe(403)
      expect(await noticeFiles(w)).toEqual([])
    }))
})

/** A body that sends `first` and then nothing until `end()`. */
function stalled(first: Uint8Array) {
  let close: () => void = () => {}
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(first)
      close = () => {
        try {
          controller.close()
        } catch {
          // Already cancelled.
        }
      }
    },
  })
  return { stream, end: () => close() }
}

const SLOW = { minBytes: 1024, windowMs: 300 }
const headOf = (name: string) =>
  new TextEncoder().encode(`--x\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n1`)
const postStream = (w: PayWorld, token: string, stream: ReadableStream<Uint8Array>) =>
  w.app.request(`/pay/${token}/sent`, {
    method: 'POST',
    body: stream,
    duplex: 'half',
    headers: { 'content-type': 'multipart/form-data; boundary=x', origin: env.WEB_ORIGIN },
  } as RequestInit)

/** A body that keeps sending `bytes` every `everyMs`, under the minimum speed, until `end()`. */
function trickle(bytes: number, everyMs: number) {
  let timer: ReturnType<typeof setInterval> | undefined
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(headOf('amount'))
      timer = setInterval(() => {
        try {
          controller.enqueue(new Uint8Array(bytes).fill(0x31))
        } catch {
          clearInterval(timer)
        }
      }, everyMs)
    },
    cancel() {
      clearInterval(timer)
    },
  })
  return { stream, end: () => clearInterval(timer) }
}

describe('a slow sender (security review S-M1, S-M2)', T120, () => {
  it('is dropped (408, with the way back), and holds the link: another upload on it meanwhile is refused', () =>
    withRollback(async (tx) => {
      const w = await page(tx, { proofSpeed: SLOW })
      const token = await w.tokenOf()
      const slow = stalled(headOf('amount'))
      const hung = postStream(w, token, slow.stream)
      const meanwhile = await send(w, token, { file: { bytes: photoWithGps() } })
      expect(meanwhile.status).toBe(429)
      expect(await meanwhile.text()).toContain(esc(T.proofStillSending))
      const res = await hung
      slow.end()
      expect(res.status).toBe(408)
      const page408 = await res.text()
      expect(page408).toContain(esc(T.proofTooSlow))
      expect(page408).toContain(`<a href="/pay/${token}">${T.backToPage}</a>`)
      expect(await noticeFiles(w)).toEqual([])
    }))

  it('a trickle that keeps sending, but under the minimum speed, is dropped too', () =>
    withRollback(async (tx) => {
      const w = await page(tx, { proofSpeed: SLOW })
      const token = await w.tokenOf()
      const slow = trickle(100, 50)
      const res = await postStream(w, token, slow.stream)
      slow.end()
      expect(res.status).toBe(408)
    }))

  it("one company's stalled uploads don't hold another's buyers; its own get the form back", () =>
    withRollback(async (tx) => {
      // Two slots a company, as in production; each stalled upload is told when it holds one.
      const real = createProofSlots({ perAddress: false })
      let taken = 0
      let both: () => void = () => {}
      const twoTaken = new Promise<void>((resolve) => {
        both = resolve
      })
      const slots: ProofSlots = {
        take(token, org) {
          const got = real.take(token, org)
          if (typeof got === 'function' && ++taken === 2) both()
          return got
        },
      }
      const a = await page(tx, { proofSpeed: { minBytes: 1, windowMs: 60_000 }, proofSlots: slots })
      const second = await a.sell('C-01', a.adaeze.id)
      const stalls = [stalled(headOf('amount')), stalled(headOf('amount'))]
      const tokens = [await a.tokenOf(), await a.tokenOf(second)]
      const hung = stalls.map((st, i) => postStream(a, tokens[i] ?? '', st.stream))
      await twoTaken
      // Company A is full: its buyer's form comes back with the file field saying so.
      const third = await a.sell('C-02', a.adaeze.id)
      const busy = await send(a, await a.tokenOf(third), { file: { bytes: photoWithGps() } })
      expect(busy.status).toBe(422)
      const html = await busy.text()
      expect(html).toContain(esc(T.proofBusy))
      expect(html).toContain('<details id="sent" open>')
      // Company B is not.
      const b = await payWorld(tx, { page: true, proofSlots: slots })
      const ok = await send(b, await b.tokenOf(), { file: { bytes: photoWithGps() } })
      expect(ok.status).toBe(303)
      for (const st of stalls) st.end()
      await Promise.allSettled(hung)
    }))
})

describe('payments.transferProof and the 90 days', T120, () => {
  async function withFile(tx: DbOrTx) {
    const w = await page(tx)
    const token = await w.tokenOf()
    await send(w, token, { file: { bytes: photoWithGps() } })
    const r = await tx.execute<{ id: string; file_id: string }>(sql`select id, file_id
      from transfer_notices where organization_id = ${w.org.id}`)
    const n = r.rows[0]
    if (!n) throw new Error('no notice')
    const api = () => w.client(w.tunde.user).client.payments
    return { w, n, api }
  }

  it('a 60-second download, audited each time; NOT_FOUND elsewhere; still there with the flag off', () =>
    withRollback(async (tx) => {
      const { w, n, api } = await withFile(tx)
      const link = await api().transferProof({ id: n.id })
      expect(Date.parse(link.expiresAt) - Date.now()).toBeLessThanOrEqual(60_000)
      await api().transferProof({ id: n.id })
      const audit = await tx.execute<{ n: number }>(sql`select count(*)::int as n from audit_events
        where organization_id = ${w.org.id} and action = 'finance.transfer_notice.proof_downloaded'
          and target_id = ${n.id}`)
      expect(audit.rows[0]?.n).toBe(2)
      const other = await createOrganization(tx)
      const stranger = await createMember(tx, other, { role: 'finance' })
      const theirs = clientAs(tx, stranger.user, { activeOrganizationId: other.id }).client
      await expect(theirs.payments.transferProof({ id: n.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      // Decision 6: the flag stops new uploads only; a file already held still downloads.
      await proofOff(w)
      await expect(api().transferProof({ id: n.id })).resolves.toMatchObject({})
      const after = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from audit_events where organization_id = ${w.org.id} and target_id = ${n.id}
          and action = 'finance.transfer_notice.proof_downloaded'`)
      expect(after.rows[0]?.n).toBe(3)
    }))

  it('the file goes 90 days after the notice closed, not before; the receipt stays', () =>
    withRollback(async (tx) => {
      const { w, n, api } = await withFile(tx)
      const input = await w.input(w.adaezeSale, '2479167.00', { email: false })
      await w.client(w.tunde.user).client.finance.receipts.record(input)
      const closedAgo = (days: number) =>
        replica(
          tx,
          sql`update transfer_notices
          set closed_at = now() - make_interval(days => ${days}) where id = ${n.id}`,
        )
      await closedAgo(89)
      expect(await deleteOldProofs(tx, new Date())).toBe(0)
      await closedAgo(91)
      expect(await deleteOldProofs(tx, new Date())).toBe(1)
      expect(await noticeFiles(w)).toEqual([{ file_id: null, status: 'received' }])
      expect((await fileRow(w, n.file_id))?.status).toBe('deleting')
      await expect(api().transferProof({ id: n.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await sweepFiles(tx, w.storage, new Date())
      expect(await fileRow(w, n.file_id)).toBeUndefined()
      expect(w.storage.keysUnder('review/')).toEqual([])
    }))

  it('a waiting notice keeps its file 180 days; the database refuses clearing it sooner', () =>
    withRollback(async (tx) => {
      const { w, n } = await withFile(tx)
      await replica(
        tx,
        sql`update transfer_notices
        set created_at = now() - interval '179 days' where id = ${n.id}`,
      )
      expect(await deleteOldProofs(tx, new Date())).toBe(0)
      const refused = async (q: SQL) => {
        try {
          await tx.transaction((s) => s.execute(q))
          return null
        } catch (error) {
          return (error as { cause?: { constraint?: string } }).cause?.constraint
        }
      }
      expect(
        await refused(sql`update transfer_notices set file_id = null where id = ${n.id}`),
      ).toBe('transfer_notices_flow')
      expect(await refused(sql`update files set status = 'deleting' where id = ${n.file_id}`)).toBe(
        'files_ready_fixed',
      )
      expect((await noticeFiles(w))[0]?.file_id).toBe(n.file_id)
    }))

  it('security review S-L3: still waiting 180 days after it was made, the file goes', () =>
    withRollback(async (tx) => {
      const { w, n } = await withFile(tx)
      await replica(
        tx,
        sql`update transfer_notices
        set created_at = now() - interval '181 days' where id = ${n.id}`,
      )
      expect(await deleteOldProofs(tx, new Date())).toBe(1)
      expect(await noticeFiles(w)).toEqual([{ file_id: null, status: 'waiting' }])
      expect((await fileRow(w, n.file_id))?.status).toBe('deleting')
    }))

  it('review R4: a file that is not released rolls its notice back, logged', () =>
    withRollback(async (tx) => {
      const { w, n } = await withFile(tx)
      const input = await w.input(w.adaezeSale, '2479167.00', { email: false })
      await w.client(w.tunde.user).client.finance.receipts.record(input)
      await replica(
        tx,
        sql`update transfer_notices set closed_at = now() - interval '91 days'
          where id = ${n.id}`,
      )
      // The file is released already (by hand), so the job's release finds nothing.
      await replica(tx, sql`update files set status = 'deleting' where id = ${n.file_id}`)
      expect(await deleteOldProofs(tx, new Date())).toBe(0)
      expect((await noticeFiles(w))[0]?.file_id).toBe(n.file_id)
    }))

  it('review R5: a notice takes only a bank receipt, never another kind of file', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      await send(w, token)
      const [notice] = await tx
        .execute<{ id: string }>(sql`select id from transfer_notices
        where organization_id = ${w.org.id}`)
        .then((r) => r.rows)
      const other = await createReadyFile(tx, w.org, { uploadedBy: w.tunde.user })
      const refused = await tx
        .transaction((s) =>
          s.execute(sql`update transfer_notices set file_id = ${other.id}
            where id = ${notice?.id}`),
        )
        .then(() => null)
        .catch((e: { cause?: { constraint?: string } }) => e.cause?.constraint)
      expect(refused).toBe('transfer_notices_flow')
    }))
})

describe('the form around the file (ui review)', T120, () => {
  it('U-B1: another field refused while a file came, the buyer is asked to choose it again', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const res = await send(w, token, { amount: '0', file: { bytes: photoWithGps() } })
      expect(res.status).toBe(422)
      const html = await res.text()
      expect(html).toContain(`<p class="error" id="sent-proof-again">${T.proofAgain}</p>`)
      expect(html).toMatch(
        /id="sent-proof"[^>]*aria-describedby="sent-proof-again sent-proof-hint"/,
      )
      expect(html).not.toMatch(/id="sent-proof"[^>]*aria-invalid/)
      expect(w.storage.keysUnder('review/')).toEqual([])
    }))

  it('U-B2, U-S1: once a notice waits, the amount is left to type, and its line says a receipt is attached', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      expect((await send(w, token, { file: { bytes: photoWithGps() } })).status).toBe(303)
      const html = await (await w.app.request(`/pay/${token}?sent=1`)).text()
      expect(html).toMatch(/<input id="sent-amount" name="amount"[^>]* value=""/)
      expect(html).toContain(`${T.receiptAttached}</li>`)
      expect(html).toContain(`<p class="hint" id="sent-proof-same">`)
    }))

  it('U-S3: a body over the limit gets the way back to the page, under an "i"', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const over = new Uint8Array(6 * MIB).fill(0x20)
      const res = await send(w, token, { file: { bytes: over, type: 'application/pdf' } })
      expect(res.status).toBe(413)
      const html = await res.text()
      expect(html).toContain(esc(T.proofBodyTooBig))
      expect(html).toContain(`<a href="/pay/${token}">${T.backToPage}</a>`)
      expect(html).toContain('<circle cx="12" cy="12" r="10"/>')
    }))
})
