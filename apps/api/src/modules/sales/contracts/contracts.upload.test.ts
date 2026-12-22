import { MIB } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { sampleJpeg } from '@/db/sample-files'
import { files } from '@/db/schema'
import { incomingKey } from '@/storage'
import { withRollback } from '@/test/db'
import { SAMPLE_PDF, type TestUser } from '@/test/factories'
import { type ContractsWorld, contractsWorld } from './contracts.test-world'

// The security review: the shared upload pipeline's checks apply to `sales_contract` (plan §4):
// Sales edit to start, PDF only by name and type, 25 MB, and the bytes sniffed at completion.

const EXE = new TextEncoder().encode('MZ\x90\x00 This program cannot be run in DOS mode')

/** Starts a `sales_contract` upload as `user`, sends `body` and completes it. */
async function send(w: ContractsWorld, user: TestUser, body: Uint8Array, name = 'Contract.pdf') {
  const c = w.client(user).client
  const started = await c.files.startUpload({
    purpose: 'sales_contract',
    name,
    size: body.length,
    type: 'application/pdf',
  })
  const [row] = await w.tx
    .select({ uploadId: files.uploadId })
    .from(files)
    .where(eq(files.id, started.fileId))
  const parts = w.storage.uploadAll(
    incomingKey(w.org.id, started.fileId),
    row?.uploadId ?? '',
    body,
  )
  return c.files.completeUpload({ fileId: started.fileId, parts })
}

describe('signed contracts: the upload pipeline', () => {
  it('takes a PDF from Sales end to end as version 1', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const done = await send(w, w.grace.user, SAMPLE_PDF)
      expect(done.contentType).toBe('application/pdf')
      const v = await w.contracts().add({ subscriptionId: w.sub, fileId: done.fileId })
      expect(v.versionNo).toBe(1)
    }))

  it('refuses another format by name and a file over 25 MB before anything is stored', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const start = w.client(w.grace.user).client.files.startUpload
      const base = { purpose: 'sales_contract', name: 'Contract.pdf', size: 1000 } as const
      await expect(
        start({ ...base, name: 'Contract.docx', type: 'application/msword' }),
      ).rejects.toMatchObject({
        data: { reason: 'file_type' },
        message: 'Upload the signed contract as one PDF, up to 25 MB.',
      })
      await expect(start({ ...base, name: 'Scan.jpg', type: 'image/jpeg' })).rejects.toMatchObject({
        data: { reason: 'file_type' },
      })
      await expect(
        start({ ...base, size: 26 * MIB, type: 'application/pdf' }),
      ).rejects.toMatchObject({ data: { reason: 'file_too_large' } })
    }))

  it('refuses a program or a photo renamed .pdf by its bytes', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      for (const body of [EXE, sampleJpeg([150, 150, 150], 16, 16)]) {
        await expect(send(w, w.grace.user, body)).rejects.toMatchObject({
          code: 'BAD_REQUEST',
          data: { reason: 'file_type' },
        })
      }
    }))

  it('lets only Sales edit start one: Facility and a Viewer are refused', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      for (const user of [w.facility.user, w.viewer.user]) {
        await expect(send(w, user, SAMPLE_PDF)).rejects.toMatchObject({
          code: 'FORBIDDEN',
          data: { reason: 'permission' },
        })
      }
    }))
})
