import { ORPCError } from '@orpc/client'
import type {
  CreateDiaryEntryInput,
  CreateDiaryEntryOutput,
  ReceiveGoodsInput,
  ReceiveGoodsOutput,
} from '@vento/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UploadError } from '@/lib/upload/upload-error'
import { backoffMs } from './classify'
import { entryPhotos, listEntries, removeEntry, resumePaused, saveEntry } from './outbox'
import { freshPhone, HALIMA, KUNLE, newDelivery, newEntry, photo } from './outbox.test-helpers'
import { createSyncEngine, type SyncDeps, UploadFailure } from './sync'

beforeEach(freshPhone)

const refused = (code: string, reason: string, data: Record<string, unknown> = {}) =>
  new ORPCError(code, { defined: true, message: `Refused: ${reason}`, data: { reason, ...data } })

function fakeApi(overrides: Partial<SyncDeps> = {}) {
  let clock = Date.UTC(2026, 10, 30, 8)
  let uploads = 0
  const sent: CreateDiaryEntryInput[] = []
  const deps: SyncDeps = {
    create: vi.fn(async (input: CreateDiaryEntryInput) => {
      sent.push(input)
      return { replayed: false } as unknown as CreateDiaryEntryOutput
    }),
    receive: vi.fn(async () => {
      throw new Error('no deliveries here')
    }),
    upload: vi.fn(async () => `01938000-0000-7000-8000-${String(++uploads).padStart(12, '0')}`),
    abortUpload: vi.fn(async () => {}),
    isOnline: () => true,
    now: () => clock,
    ...overrides,
  }
  return { deps, sent, tick: (ms: number) => (clock += ms) }
}

describe('sync engine', () => {
  it('sends oldest first, one at a time, each photo before its entry', async () => {
    const first = newEntry(HALIMA)
    const second = newEntry(HALIMA)
    await saveEntry(first, [photo()])
    await saveEntry(second, [])
    let inFlight = 0
    const { deps, sent } = fakeApi()
    deps.create = vi.fn(async (input: CreateDiaryEntryInput) => {
      inFlight++
      expect(inFlight).toBe(1)
      await Promise.resolve()
      inFlight--
      sent.push(input)
      return { replayed: false } as unknown as CreateDiaryEntryOutput
    })
    const report = await createSyncEngine(deps).run(HALIMA)
    expect(report.synced).toEqual([first.clientId, second.clientId])
    expect(sent[0]?.photos).toHaveLength(1)
    expect(sent[0]).toMatchObject({ clientId: first.clientId, expectedUserId: HALIMA.userId })
    expect(deps.upload).toHaveBeenCalledTimes(2)
    expect(await listEntries(HALIMA)).toEqual([])
  })

  it('retries a timed-out save with the same clientId, so the server keeps one entry', async () => {
    const entry = newEntry(HALIMA)
    await saveEntry(entry, [])
    const { deps, sent, tick } = fakeApi()
    const create = deps.create
    deps.create = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'))
      .mockImplementation(create)
    const engine = createSyncEngine(deps)
    expect((await engine.run(HALIMA)).stopped).toBe('retry')
    const [waiting] = await listEntries(HALIMA)
    expect(waiting).toMatchObject({ status: 'waiting', attempts: 1, waited: true })
    tick(backoffMs(1))
    expect((await engine.run(HALIMA)).synced).toEqual([entry.clientId])
    expect(sent.map((s) => s.clientId)).toEqual([entry.clientId])
    expect(sent[0]?.queued).toBe(true)
  })

  it('pauses on an expired session and resumes only for the same person', async () => {
    await saveEntry(newEntry(HALIMA), [])
    await saveEntry(newEntry(HALIMA), [])
    const { deps } = fakeApi()
    deps.create = vi.fn().mockRejectedValue(new ORPCError('UNAUTHORIZED', { status: 401 }))
    expect((await createSyncEngine(deps).run(HALIMA)).stopped).toBe('paused')
    expect((await listEntries(HALIMA)).map((e) => e.status)).toEqual(['paused', 'paused'])
    expect(await resumePaused(KUNLE)).toBe(0)
    expect(await resumePaused(HALIMA)).toBe(2)
    const ok = fakeApi()
    expect((await createSyncEngine(ok.deps).run(HALIMA)).synced).toHaveLength(2)
  })

  it('never sends one person’s entries as another', async () => {
    await saveEntry(newEntry(HALIMA), [])
    const { deps, sent } = fakeApi()
    await createSyncEngine(deps).run(KUNLE)
    expect(sent).toEqual([])
  })

  it('keeps a refused entry with its reason and carries on with the next', async () => {
    const archived = newEntry(HALIMA)
    const fine = newEntry(HALIMA)
    await saveEntry(archived, [])
    await saveEntry(fine, [])
    const { deps } = fakeApi()
    const create = deps.create
    deps.create = vi
      .fn()
      .mockRejectedValueOnce(refused('CONFLICT', 'project_archived'))
      .mockImplementation(create)
    const report = await createSyncEngine(deps).run(HALIMA)
    expect(report.synced).toEqual([fine.clientId])
    const [kept] = await listEntries(HALIMA)
    expect(kept?.status).toBe('refused')
    expect(kept?.refusal?.message).toBe(
      'Victoria Gardens Phase 2 was archived. Copy your text before removing this entry.',
    )
    // The 7 days before it's deleted count from here.
    expect(kept?.refusal?.at).toBe(new Date(deps.now()).toISOString())
  })

  it('uploads swept photos again on file_unavailable, then saves', async () => {
    const entry = newEntry(HALIMA)
    await saveEntry(entry, [photo(), photo()])
    const { deps } = fakeApi()
    const create = deps.create
    // The first photo's full file (the first upload) was swept.
    const swept = '01938000-0000-7000-8000-000000000001'
    deps.create = vi
      .fn()
      .mockRejectedValueOnce(refused('BAD_REQUEST', 'file_unavailable', { fileIds: [swept] }))
      .mockImplementation(create)
    const report = await createSyncEngine(deps).run(HALIMA)
    expect(report.synced).toEqual([entry.clientId])
    // Two photos × two files, then the swept photo's two files again.
    expect(deps.upload).toHaveBeenCalledTimes(6)
  })

  it('refuses one photo on its own, for "Send without this photo"', async () => {
    const entry = newEntry(HALIMA)
    await saveEntry(entry, [photo()])
    const { deps } = fakeApi()
    deps.upload = vi
      .fn()
      .mockRejectedValue(new UploadFailure(refused('BAD_REQUEST', 'file_metadata'), null))
    await createSyncEngine(deps).run(HALIMA)
    const [kept] = await listEntries(HALIMA)
    expect(kept?.refusal?.reason).toBe('photo')
    expect((await entryPhotos(entry.clientId))[0]?.status).toBe('rejected')
  })

  it('drops its own abandoned uploads when the server says too many are in progress', async () => {
    await saveEntry(newEntry(HALIMA), [photo()])
    const { deps, tick } = fakeApi()
    deps.upload = vi
      .fn()
      .mockRejectedValueOnce(new UploadFailure(new TypeError('Failed to fetch'), 'stale-upload'))
      .mockRejectedValueOnce(
        new UploadFailure(new ORPCError('TOO_MANY_REQUESTS', { status: 429 }), null),
      )
    const engine = createSyncEngine(deps)
    await engine.run(HALIMA)
    tick(backoffMs(1))
    await engine.run(HALIMA)
    expect(deps.abortUpload).toHaveBeenCalledWith('stale-upload')
  })

  it('backs off from 5 seconds, capped at 2 minutes', () => {
    expect([1, 2, 3, 4, 5, 6, 12].map(backoffMs)).toEqual([
      5000, 10_000, 20_000, 40_000, 80_000, 120_000, 120_000,
    ])
  })

  it('lets only one runner in a browser send at a time', async () => {
    await saveEntry(newEntry(HALIMA), [])
    let held = false
    const locks = {
      async request(
        _name: string,
        _o: { ifAvailable: true },
        cb: (lock: unknown) => Promise<void>,
      ) {
        if (held) return cb(null)
        held = true
        try {
          return await cb({})
        } finally {
          held = false
        }
      },
    }
    const a = fakeApi({ locks })
    const b = fakeApi({ locks })
    const [one, two] = await Promise.all([
      createSyncEngine(a.deps).run(HALIMA),
      createSyncEngine(b.deps).run(HALIMA),
    ])
    expect([one.stopped, two.stopped]).toContain('busy')
    expect(a.sent.length + b.sent.length).toBe(1)
  })

  it('waits for a signal before sending anything', async () => {
    await saveEntry(newEntry(HALIMA), [])
    const { deps, sent } = fakeApi({ isOnline: () => false })
    expect((await createSyncEngine(deps).run(HALIMA)).stopped).toBe('offline')
    expect(sent).toEqual([])
  })

  it('skips an entry Undo removed before sending started, and sends nothing for it', async () => {
    const first = newEntry(HALIMA)
    const undone = newEntry(HALIMA)
    await saveEntry(first, [])
    await saveEntry(undone, [])
    const { deps, sent } = fakeApi()
    const create = deps.create
    deps.create = vi.fn(async (input: CreateDiaryEntryInput, signal: AbortSignal) => {
      // Undo on the second entry while the first is on its way.
      await removeEntry(undone.clientId, { unlessSending: true })
      return create(input, signal)
    })
    const report = await createSyncEngine(deps).run(HALIMA)
    expect(report).toEqual({
      synced: [first.clientId],
      kinds: ['diary'],
      refused: [],
      stopped: null,
    })
    expect(sent.map((s) => s.clientId)).toEqual([first.clientId])
  })

  it('deletes entries past the 30-day limit before sending', async () => {
    const old = newEntry(HALIMA, { savedAt: '2026-10-30T07:00:00.000Z' })
    await saveEntry(old, [])
    const { deps, sent } = fakeApi()
    expect((await createSyncEngine(deps).run(HALIMA)).synced).toEqual([])
    expect(sent).toEqual([])
    expect(await listEntries(HALIMA)).toEqual([])
  })

  it('sends each entry by its kind: diary entries to the diary, deliveries to goods received', async () => {
    const entry = newEntry(HALIMA)
    const delivery = newDelivery(HALIMA)
    await saveEntry(entry, [photo()])
    await saveEntry(delivery, [photo()])
    const received: ReceiveGoodsInput[] = []
    const { deps, sent } = fakeApi()
    deps.receive = vi.fn(async (input: ReceiveGoodsInput) => {
      received.push(input)
      return { replayed: false } as unknown as ReceiveGoodsOutput
    })
    const report = await createSyncEngine(deps).run(HALIMA)
    expect(report.kinds).toEqual(['diary', 'goods'])
    expect(sent.map((s) => s.clientId)).toEqual([entry.clientId])
    expect(received).toHaveLength(1)
    expect(received[0]).toMatchObject({
      clientId: delivery.clientId,
      expectedUserId: HALIMA.userId,
      purchaseOrderId: delivery.payload.purchaseOrderId,
      queued: true,
      savedOnDeviceAt: delivery.savedAt,
    })
    expect(received[0]?.photos).toEqual([
      { fileId: expect.any(String), thumbFileId: expect.any(String) },
    ])
    const purposes = vi.mocked(deps.upload).mock.calls.map((call) => call[2])
    expect(purposes).toEqual(['site_photo', 'site_photo', 'delivery_note', 'delivery_note'])
  })

  it('keeps a delivery the PO can no longer take, with the server’s words', async () => {
    const delivery = newDelivery(HALIMA)
    await saveEntry(delivery, [photo()])
    const words =
      'Only 0 bags are left on PO-0007 for Cement 42.5R. Raise another PO for the extra.'
    const { deps } = fakeApi()
    deps.receive = vi.fn().mockRejectedValue(
      new ORPCError('CONFLICT', {
        defined: true,
        message: words,
        data: { reason: 'over_receipt' },
      }),
    )
    await createSyncEngine(deps).run(HALIMA)
    const [kept] = await listEntries(HALIMA)
    expect(kept).toMatchObject({
      status: 'refused',
      refusal: { reason: 'over_receipt', message: words },
    })
  })

  it('words a delivery refused at upload as a delivery, from inside the upload error', async () => {
    await saveEntry(newDelivery(HALIMA), [photo()])
    const { deps } = fakeApi()
    deps.purchasingOn = () => false
    // As lib/upload's toUploadError wraps the server's answer.
    const gone = new ORPCError('NOT_FOUND', { status: 404, message: 'Not found' })
    deps.upload = vi
      .fn()
      .mockRejectedValue(
        new UploadFailure(new UploadError('x', 'refused', true, { cause: gone }), null),
      )
    await createSyncEngine(deps).run(HALIMA)
    const [kept] = await listEntries(HALIMA)
    expect(kept).toMatchObject({
      status: 'refused',
      refusal: { message: "Purchasing isn't available in Vento Homes Ltd right now." },
    })
  })
})
