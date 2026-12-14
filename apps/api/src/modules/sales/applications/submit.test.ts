import { and, eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sampleJpeg, samplePdf, samplePng } from '@/db/sample-files'
import { auditEvents, files, salesApplicationDetails } from '@/db/schema'
import { logger } from '@/lib/logger'
import { jpegMetadataProblem } from '@/modules/files/jpeg-segments'
import { applicationIdRef } from '@/pii/application-ids'
import { idHash } from '@/pii/id-numbers'
import { openValue } from '@/pii/sealed-values'
import { ADAEZE, NIN, PHOTO, publicWorld } from '@/public/application.test-world'
import { withRollback } from '@/test/db'
import { withdrawApplication } from './send.service'

// The public submit (plan §4 `submit.ts`, §12 "Submit" and "Abuse"): one transaction that seals
// the ID number for the application, keeps the files under `review/` with no uploader and marks
// the link submitted; every refusal, the honeypot and a dead link store nothing but the count.

afterEach(() => {
  vi.restoreAllMocks()
})

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0))
const GPS = ascii('GPS 6.4698N 3.5852E')
const withExif = (jpeg: Uint8Array) => {
  const body = [...ascii('Exif'), 0, 0, ...GPS]
  const length = body.length + 2
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe1,
    length >> 8,
    length & 0xff,
    ...body,
    ...jpeg.subarray(2),
  ])
}
const has = (bytes: Uint8Array, needle: number[]) =>
  bytes.some((_, i) => needle.every((b, j) => bytes[i + j] === b))

describe('a submit that goes through', () => {
  it('seals the ID for the application, holds the photo under review/ and says thank you', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const posted = await w.post()
      // Without the script: a 303 to a GET, so a refresh never sends the form again.
      expect(posted.status).toBe(303)
      expect(posted.headers.get('location')).toBe(`/apply/${w.token}/thanks`)
      const res = await w.follow(posted)
      expect(res.status).toBe(200)
      const html = await res.text()
      expect(html).toContain('Thank you, Adaeze.')
      expect(html).toContain('Your reference is APP-')
      expect(html).not.toContain(NIN)
      const { link } = await w.stored()
      expect(link?.status).toBe('submitted')
      expect(link?.submittedAt).not.toBeNull()
      expect(link?.formSnapshot).not.toBeNull()
      const [d] = await tx
        .select()
        .from(salesApplicationDetails)
        .where(eq(salesApplicationDetails.applicationId, w.sent.application.id))
      expect(d).toMatchObject({
        name: 'Adaeze Okonkwo',
        phone: '+447911123456',
        idNumberLast4: '6789',
      })
      if (!d?.idNumberCiphertext || !d.idNumberKeyId || !d.idNumberHash)
        throw new Error('not sealed')
      const ref = applicationIdRef(w.org.id, w.sent.application.id)
      const sealed = { ciphertext: d.idNumberCiphertext, keyId: d.idNumberKeyId }
      expect(await openValue(tx, ref, sealed)).toBe(NIN)
      const kycHash = await idHash(tx, w.org.id, { type: 'nin', country: null, number: NIN })
      expect(d.idNumberHash.equals(kycHash)).toBe(true)
      const [file] = await tx
        .select()
        .from(files)
        .where(eq(files.id, d.idScanFileId ?? ''))
      expect(file?.objectKey).toBe(`review/org/${w.org.id}/${file?.id}`)
      expect(file).toMatchObject({
        uploadedByUserId: null,
        status: 'ready',
        originalName: 'ID photo.jpg',
      })
      expect(file?.attachedAt).not.toBeNull()
      expect(w.storage.hasObject(file?.objectKey ?? '')).toBe(true)
      expect((await w.app.request(`/apply/${w.token}`)).status).toBe(404)
    }))

  it('answers the script with the thank-you fragment', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const res = await w.post({ json: true })
      expect(res.status).toBe(200)
      const body = (await res.json()) as { status: string; html: string; title: string }
      expect(body.status).toBe('submitted')
      expect(body.html).toContain('Thank you, Adaeze.')
      expect(body.title).toBe(`Thank you · ${w.victoria.name}`)
    }))

  it('strips a photo’s Exif and GPS on the server; a company may send its CAC as a PDF', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const put = vi.spyOn(w.storage, 'putObject')
      const company: Record<string, string> = {
        ...ADAEZE,
        kind: 'company',
        name: 'Okonkwo Holdings Ltd',
        rcNumber: '1789234',
        directorName: 'Adaeze Okonkwo',
      }
      const { occupation: _o, ...fields } = company
      const res = await w.post({
        fields,
        files: {
          idScanFile: { bytes: withExif(PHOTO) },
          cacFile: { bytes: samplePdf('CAC'), type: 'application/pdf', name: 'cac.pdf' },
        },
      })
      expect(res.status).toBe(303)
      const stored = put.mock.calls.map((c) => ({ key: c[0], bytes: c[1], type: c[2] }))
      expect(stored.map((s) => s.type).sort()).toEqual(['application/pdf', 'image/jpeg'])
      const photo = stored.find((s) => s.type === 'image/jpeg')?.bytes ?? new Uint8Array()
      expect(jpegMetadataProblem(photo)).toBeNull()
      expect(has(photo, GPS)).toBe(false)
    }))

  it('keeps the home chosen when it can still be sold, and takes the snapshot on a first POST', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const unitId = await w.unitId('A-01')
      expect((await w.post({ fields: { ...ADAEZE, interest: `unit:${unitId}` } })).status).toBe(303)
      const [d] = await tx
        .select({ unit: salesApplicationDetails.interestUnitId })
        .from(salesApplicationDetails)
        .where(eq(salesApplicationDetails.applicationId, w.sent.application.id))
      expect(d?.unit).toBe(unitId)
      expect((await w.stored()).link?.openedAt).not.toBeNull()
    }))
})

describe('refused submits store nothing but the count', () => {
  it('re-renders the form with every error, everything kept but the ID number and files', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const put = vi.spyOn(w.storage, 'putObject')
      const res = await w.post({
        fields: { ...ADAEZE, idNumber: '701234567', email: 'adaeze@', declarationConfirmed: '' },
        files: {},
      })
      expect(res.status).toBe(422)
      const html = await res.text()
      expect(html).toContain('Check 4 answers')
      expect(html).toContain('NIN has 11 digits. This one has 9.')
      expect(html).toContain('Add a photo of your ID')
      expect(html).toContain('Type your ID number again and add the photo again.')
      expect(html).toContain('>22 Stanmore Road, London</textarea>')
      expect(html).toContain('value="adaeze@"')
      expect(html).not.toContain('701234567')
      expect(put).not.toHaveBeenCalled()
      expect(await w.stored()).toMatchObject({
        details: 0,
        files: 0,
        link: { refusedSubmits: 1, status: 'sent', formSnapshot: null },
      })
    }))

  it('refuses by content: a PNG named .jpg, a PDF for the ID, 11 MB, a third file', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const answer = async (post: Parameters<typeof w.post>[0]) =>
        (
          (await (await w.post({ ...post, json: true })).json()) as {
            errors: Record<string, string>
          }
        ).errors
      expect((await answer({ files: { idScanFile: { bytes: samplePng() } } })).idScanFile).toBe(
        "That file isn't a JPEG photo. Take a new photo or choose a JPEG.",
      )
      expect(
        (
          await answer({
            files: { idScanFile: { bytes: samplePdf('ID'), type: 'application/pdf' } },
          })
        ).idScanFile,
      ).toContain("isn't a JPEG")
      const big = new Uint8Array(11 * 1024 * 1024)
      big.set(sampleJpeg([1, 2, 3], 8, 8))
      expect((await answer({ files: { idScanFile: { bytes: big } } })).idScanFile).toBe(
        'That file is 11 MB. The limit is 10 MB. Use a smaller photo.',
      )
      // A file in no file field: the body is malformed, said for the form, not the ID photo.
      const third = await w.post({
        files: { idScanFile: { bytes: PHOTO }, cacFile: { bytes: PHOTO }, extra: { bytes: PHOTO } },
        json: true,
      })
      expect(third.status).toBe(422)
      expect(await third.json()).toMatchObject({ status: 'error' })
      expect(await w.stored()).toMatchObject({ details: 0, files: 0, link: { refusedSubmits: 4 } })
    }))

  it('the honeypot gets a thank-you, stores nothing and leaves the link open', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const res = await w.post({ fields: { ...ADAEZE, hp_ref: 'https://spam.example' } })
      expect(res.status).toBe(200)
      const html = await res.text()
      expect(html).toContain('Thank you, Adaeze.')
      expect(html).not.toContain('Your reference')
      expect(await w.stored()).toMatchObject({
        details: 0,
        files: 0,
        link: { refusedSubmits: 0, status: 'sent' },
      })
      expect((await w.app.request(`/apply/${w.token}`)).status).toBe(200)
    }))

  it('a withdrawn or used link gets the used-link page and stores nothing', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      await withdrawApplication(w.graceCtx, w.sent.application.id)
      const res = await w.post({ json: true })
      expect(res.status).toBe(404)
      expect(await res.json()).toMatchObject({
        status: 'gone',
        message: `This application link has already been used or has expired. Ask ${w.victoria.name} for a new one.`,
      })
      expect(await w.stored()).toMatchObject({ details: 0, files: 0, link: { refusedSubmits: 0 } })
    }))

  it('locks the link on the 10th refusal and tells its sender after the commit', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const bad = { fields: { ...ADAEZE, pep: '' }, json: true }
      for (let i = 0; i < 9; i++) expect((await w.post(bad)).status).toBe(422)
      expect(w.mailer.messages).toHaveLength(0)
      const tenth = await w.post(bad)
      expect(tenth.status).toBe(404)
      const { link } = await w.stored()
      expect(link).toMatchObject({
        status: 'withdrawn',
        withdrawnReason: 'locked',
        withdrawnByUserId: null,
        refusedSubmits: 10,
      })
      const [mail] = w.mailer.messages
      expect(w.mailer.messages).toHaveLength(1)
      expect(mail?.to).toBe(w.grace.user.email)
      expect(mail?.subject).toContain('was locked')
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.application.link_locked'),
          ),
        )
      expect(event?.actorName).toBe('System')
      expect(event?.ipMasked).toBeNull()
      expect((await w.post()).status).toBe(404)
    }))
})

describe('a planted ID number (decision 0041) never leaves the sealed column', () => {
  it('is in no log line, audit row, error, thank-you or email', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const planted = '70999888777'
      const logs = [vi.spyOn(logger, 'info'), vi.spyOn(logger, 'warn'), vi.spyOn(logger, 'error')]
      const bodies: string[] = []
      const refused = { ...ADAEZE, idNumber: planted, pep: '' }
      // Refused (no-JS and script), a number one digit too long, then on to the lock and its email.
      bodies.push(await (await w.post({ fields: refused })).text())
      bodies.push(await (await w.post({ fields: refused, json: true })).text())
      const long = { ...ADAEZE, idNumber: `${planted}1` }
      bodies.push(await (await w.post({ fields: long, json: true })).text())
      for (let i = 0; i < 7; i++) bodies.push(await (await w.post({ fields: refused })).text())
      expect(w.mailer.messages).toHaveLength(1)
      // Accepted, no-JS and script, on two links.
      const ok = { fields: { ...ADAEZE, idNumber: planted } }
      const other = await publicWorld(tx)
      bodies.push(await (await other.follow(await other.post(ok))).text())
      const second = (await other.send({ name: 'Ngozi Eze' })).url.split('/apply/')[1] ?? ''
      bodies.push(await (await other.post({ ...ok, json: true }, second)).text())
      const audit = await tx
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.organizationId, other.org.id))
      const everything = JSON.stringify([
        bodies,
        logs.map((l) => l.mock.calls),
        audit,
        await tx.select().from(auditEvents).where(eq(auditEvents.organizationId, w.org.id)),
        w.mailer.messages,
      ])
      expect(bodies.filter((b) => b.includes('Thank you, Adaeze.'))).toHaveLength(2)
      expect(everything).not.toContain(planted)
      expect(everything).not.toContain(planted.slice(0, 9))
    }))
})

describe('a submit that can’t finish', () => {
  /** The route's steps up to the submit, so a test can step in between. */
  async function prepared(
    w: Awaited<ReturnType<typeof publicWorld>>,
    tx: Parameters<Parameters<typeof withRollback>[0]>[0],
  ) {
    const { liveFeatureStore } = await import('@/platform/feature-store')
    const { formFacts, lookupApplicationLink } = await import('./public-model')
    const { checkSubmission } = await import('./submit')
    const lookup = await lookupApplicationLink(tx, liveFeatureStore(tx), w.token, new Date())
    if (lookup.state !== 'live') throw new Error('link not live')
    const facts = await formFacts(tx, lookup.link, lookup.landOn, new Date(), { take: false })
    const checked = checkSubmission(facts, ADAEZE, { idScanFile: PHOTO, cacFile: null })
    if (!checked.ok) throw new Error('refused')
    return { link: lookup.link, facts, checked }
  }

  it('takes its photo back out of the bucket and stores nothing when the transaction fails', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const { submitApplication } = await import('./submit')
      const { link, facts, checked } = await prepared(w, tx)
      const put = vi.spyOn(w.storage, 'putObject')
      vi.spyOn(tx, 'transaction').mockRejectedValueOnce(new Error('connection reset'))
      await expect(submitApplication(tx, w.storage, link, facts.snapshot, checked)).rejects.toThrow(
        'connection reset',
      )
      expect(put).toHaveBeenCalledTimes(1)
      const key = String(put.mock.calls[0]?.[0])
      expect(key.startsWith('review/')).toBe(true)
      expect(w.storage.hasObject(key)).toBe(false)
      expect(await w.stored()).toMatchObject({ details: 0, files: 0, link: { status: 'sent' } })
    }))

  it('answers gone when the link is withdrawn between the lookup and the lock', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const { submitApplication } = await import('./submit')
      const { link, facts, checked } = await prepared(w, tx)
      const put = vi.spyOn(w.storage, 'putObject')
      // The lookup saw a live link; Grace withdraws it before the submit takes its lock.
      await withdrawApplication(w.graceCtx, w.sent.application.id)
      const outcome = await submitApplication(tx, w.storage, link, facts.snapshot, checked)
      expect(outcome).toEqual({ status: 'gone' })
      const key = String(put.mock.calls[0]?.[0])
      expect(w.storage.hasObject(key)).toBe(false)
      expect(await w.stored()).toMatchObject({
        details: 0,
        files: 0,
        link: { status: 'withdrawn' },
      })
    }))
})
