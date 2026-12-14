import { and, count, eq } from 'drizzle-orm'
import { createApp } from '@/app'
import type { Auth } from '@/auth/auth'
import type { DbOrTx } from '@/db/client'
import { sampleJpeg } from '@/db/sample-files'
import { files, salesApplicationDetails, salesApplications } from '@/db/schema'
import { createMemoryTransport, type MemoryMailer } from '@/email/transports/memory'
import { createRateLimiter, type RateLimiter } from '@/lib/rate-limit'
import type { Semaphore } from '@/lib/semaphore'
import { applicationsWorld } from '@/modules/sales/applications/applications.test-world'
import { createMemoryStorage, type MemoryStorage } from '@/storage/memory-driver'

// The public application form's test world: the applications world (Victoria Gardens Phase 2,
// Grace in Sales) with an app over the transaction, an in-memory bucket and mailer, and helpers to
// post the form as a browser would (multipart), with or without the script's Accept header.

export const NIN = '70123456789'

/** A complete individual's answers as the form posts them (no files). */
export const ADAEZE: Record<string, string> = {
  kind: 'individual',
  name: 'Adaeze Okonkwo',
  phoneCode: '44',
  phone: '7911 123456',
  email: 'adaeze@example.com',
  country: 'GB',
  address: '22 Stanmore Road, London',
  idType: 'nin',
  idNumber: NIN,
  occupation: 'Architect',
  sourceOfFunds: 'employment',
  pep: 'no',
  declarationConfirmed: 'on',
  declarationName: 'Adaeze Okonkwo',
}

export const PHOTO = sampleJpeg([120, 90, 60], 32, 24)

export type Post = {
  fields?: Record<string, string>
  files?: Record<string, { bytes: Uint8Array; name?: string; type?: string }>
  json?: boolean
  headers?: Record<string, string>
}

export function formOf(post: Post): FormData {
  const form = new FormData()
  for (const [k, v] of Object.entries(post.fields ?? ADAEZE)) form.append(k, v)
  const filesToSend = post.files ?? { idScanFile: { bytes: PHOTO } }
  for (const [k, f] of Object.entries(filesToSend)) {
    form.append(
      k,
      new File([f.bytes as Uint8Array<ArrayBuffer>], f.name ?? 'adaeze-okonkwo-nin.jpg', {
        type: f.type ?? 'image/jpeg',
      }),
    )
  }
  return form
}

export async function publicWorld(
  tx: DbOrTx,
  options: { limiter?: RateLimiter; submitSlots?: Semaphore; bodyDeadlineMs?: number } = {},
) {
  const w = await applicationsWorld(tx)
  const storage: MemoryStorage = createMemoryStorage()
  const mailer: MemoryMailer = createMemoryTransport()
  const app = createApp({
    db: tx as Parameters<typeof createApp>[0]['db'],
    auth: {} as Auth,
    mailer,
    storage,
    rateLimiter: options.limiter ?? createRateLimiter(false),
    submitSlots: options.submitSlots,
    applyBodyDeadlineMs: options.bodyDeadlineMs,
  })
  const sent = await w.send()
  const token = sent.url.split('/apply/')[1] ?? ''
  const post = (p: Post = {}, at = token) =>
    app.request(`/apply/${at}`, {
      method: 'POST',
      body: formOf(p),
      headers: { ...(p.json ? { accept: 'application/json' } : {}), ...p.headers },
    })
  /** A no-JS submit's 303, followed as the browser would: the thank-you page. */
  const follow = async (res: Response) => {
    const to = res.headers.get('location')
    if (res.status !== 303 || !to) return res
    return app.request(to)
  }
  /** What a submit stored: the link's row, details and files. */
  const stored = async () => {
    const [link] = await tx
      .select()
      .from(salesApplications)
      .where(eq(salesApplications.id, sent.application.id))
    const [details] = await tx
      .select({ n: count() })
      .from(salesApplicationDetails)
      .where(eq(salesApplicationDetails.applicationId, sent.application.id))
    const [held] = await tx
      .select({ n: count() })
      .from(files)
      .where(and(eq(files.organizationId, w.org.id), eq(files.purpose, 'application_document')))
    return { link, details: details?.n ?? 0, files: held?.n ?? 0 }
  }
  return { ...w, app, storage, mailer, sent, token, post, follow, stored }
}

export type PublicWorld = Awaited<ReturnType<typeof publicWorld>>
