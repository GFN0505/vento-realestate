import { describe, expect, it } from 'vitest'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import type { Tx } from './statements.gaps.test-world'
import { type StatementsWorld, statementsWorld } from './statements.test-world'

// Finance slice 14 PR 1 (plan §6, §9 "Isolation", "Entity scoping", "Permissions"): every
// procedure, for another organization, another company, a project-limited member and each role.

const T = { timeout: 120_000 }

const startInput = (account: string) => ({
  collectionAccountId: account,
  fileName: 'x.csv',
  fileBytes: 1,
  fileSha256: 'b'.repeat(64),
  headerRow: 1,
  mapping: { date: 'A', narration: 'B', credit: 'C', debit: 'D' },
  headings: {},
  rowCount: 1,
})

/** An imported statement, a staged job, and a recorded receipt on Victoria's Wema account. */
async function seeded(tx: Tx) {
  const w = await statementsWorld(tx)
  const statementId = await w.importLines([{ narration: 'NIP', credit: '1,000.00' }], {
    closing: '0.00',
  })
  const line = await w.only(statementId)
  const jobId = await w.stage([{ narration: 'STAGED', credit: '2.00' }])
  const made = await w.record(w.tunde.user, w.sale, '1000.00')
  return { w, statementId, lineId: line.id, jobId, receiptId: made.receipt.id }
}
type Seeded = Awaited<ReturnType<typeof seeded>>
type Api = ReturnType<StatementsWorld['statements']>

const row = { rowNumber: 2, cells: { date: TODAY, narration: 'X', credit: '1.00' } }

/** Every write that takes an id of the seeded organization. */
const writes = (api: Api, s: Seeded, sale: string): [string, () => Promise<unknown>][] => [
  ['start', () => api.start(startInput(s.w.wema))],
  ['addRows', () => api.addRows({ jobId: s.jobId, rows: [row] })],
  ['preview', () => api.preview({ jobId: s.jobId })],
  ['skipRow', () => api.skipRow({ jobId: s.jobId, rowNumber: 2, skip: true })],
  ['import', () => api.import({ jobId: s.jobId, periodTo: TODAY, closingBalance: '0.00' })],
  ['undo', () => api.undo({ statementId: s.statementId })],
  ['recheck', () => api.recheck({ statementId: s.statementId })],
  ['link', () => api.link({ lineId: s.lineId, receiptId: s.receiptId })],
  ['matchPreview', () => api.matchPreview({ lineId: s.lineId, subscriptionId: sale })],
  [
    'matchLine',
    () => api.matchLine({ lineId: s.lineId, subscriptionId: sale, expectedAllocation: 'x' }),
  ],
  ['leaveLine', () => api.leaveLine({ lineId: s.lineId, note: 'Not yours' })],
  // PR 2: Record bank item.
  ['bankItem', () => api.bankItem({ lineId: s.lineId, kind: 'interest_received' })],
]

const reads = (api: Api, s: Seeded): [string, () => Promise<unknown>][] => [
  ['list', () => api.list({ collectionAccountId: s.w.wema, page: 1, pageSize: 10 })],
  ['get', () => api.get({ id: s.statementId })],
  [
    'lines',
    () => api.lines({ statementId: s.statementId, tab: 'unmatched', page: 1, pageSize: 10 }),
  ],
]

async function codes(calls: [string, () => Promise<unknown>][]) {
  const out: Record<string, string> = {}
  for (const [name, call] of calls) {
    out[name] = await call().then(
      () => 'ok',
      (e: { code?: string }) => e.code ?? 'error',
    )
  }
  return out
}

const all = (calls: [string, () => Promise<unknown>][], code: string) =>
  Object.fromEntries(calls.map(([n]) => [n, code]))

async function assertUntouched(s: Seeded) {
  expect((await s.w.only(s.statementId)).match).toBeNull()
  expect((await s.w.only(s.statementId)).left_note).toBeNull()
}

describe('another organization', T, () => {
  it('gets NOT_FOUND from every procedure, and empty latest and queue', () =>
    withRollback(async (tx) => {
      const theirs = await seeded(tx)
      const mine = await statementsWorld(tx)
      const api = mine.statements()
      const calls = [...writes(api, theirs, mine.sale), ...reads(api, theirs)]
      expect(await codes(calls)).toEqual(all(calls, 'NOT_FOUND'))
      const entityId = theirs.w.victoria.id
      expect((await api.latest({ entityId })).items).toEqual([])
      expect((await api.latest({})).items).toEqual([])
      expect((await api.unmatched({ entityId, page: 1, pageSize: 10 })).total).toBe(0)
      await assertUntouched(theirs)
    }))

  it('cannot put their sale or receipt on my line', () =>
    withRollback(async (tx) => {
      const theirs = await seeded(tx)
      const mine = await seeded(tx)
      const api = mine.w.statements()
      await expect(
        api.matchPreview({ lineId: mine.lineId, subscriptionId: theirs.w.sale }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        api.matchLine({
          lineId: mine.lineId,
          subscriptionId: theirs.w.sale,
          expectedAllocation: 'x',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(api.link({ lineId: mine.lineId, receiptId: theirs.receiptId })).rejects.toThrow()
      await assertUntouched(mine)
    }))
})

describe('company and project limits', T, () => {
  it("a Finance member limited to Parkview reaches nothing of Victoria's", () =>
    withRollback(async (tx) => {
      const s = await seeded(tx)
      const pat = await createMember(tx, s.w.org, {
        role: 'finance',
        entityIds: [s.w.parkview.id],
      })
      const api = s.w.statements(pat.user)
      const calls = [...writes(api, s, s.w.sale), ...reads(api, s)]
      expect(await codes(calls)).toEqual(all(calls, 'NOT_FOUND'))
      expect((await api.latest({})).items).toEqual([])
      expect(
        (await api.unmatched({ entityId: s.w.victoria.id, page: 1, pageSize: 10 })).total,
      ).toBe(0)
      expect((await api.unmatched({ page: 1, pageSize: 10 })).total).toBe(0)
      await assertUntouched(s)
    }))

  it('the same member imports into their own company and sees only that', () =>
    withRollback(async (tx) => {
      const s = await seeded(tx)
      const pat = await createMember(tx, s.w.org, {
        role: 'finance',
        entityIds: [s.w.parkview.id],
      })
      const id = await s.w.importLines([{ narration: 'PARK', credit: '7.00' }], {
        account: s.w.access,
        user: pat.user,
        closing: '7.00',
      })
      const api = s.w.statements(pat.user)
      expect((await api.latest({})).items.map((i) => i.statementId)).toEqual([id])
      const q = await api.unmatched({ page: 1, pageSize: 10 })
      expect(q).toMatchObject({ total: 1, naira: '7.00' })
      expect((await s.w.statements().unmatched({ page: 1, pageSize: 10 })).total).toBe(2)
    }))

  it('a project-limited Finance member gets NOT_FOUND or nothing', () =>
    withRollback(async (tx) => {
      const s = await seeded(tx)
      const pia = await createMember(tx, s.w.org, {
        role: 'finance',
        projectIds: [s.w.vg.id],
      })
      const api = s.w.statements(pia.user)
      const calls = [...writes(api, s, s.w.sale), ...reads(api, s)]
      expect(await codes(calls)).toEqual(all(calls, 'NOT_FOUND'))
      expect((await api.latest({})).items).toEqual([])
      expect((await api.unmatched({ page: 1, pageSize: 10 })).total).toBe(0)
    }))

  it("another member's staged job is invisible", () =>
    withRollback(async (tx) => {
      const s = await seeded(tx)
      const api = s.w.statements(s.w.aisha.user)
      const jobCalls = writes(api, s, s.w.sale).filter(([n]) =>
        ['addRows', 'preview', 'skipRow', 'import'].includes(n),
      )
      expect(await codes(jobCalls)).toEqual(all(jobCalls, 'NOT_FOUND'))
    }))
})

describe('roles', T, () => {
  it('a Viewer reads everything and writes nothing', () =>
    withRollback(async (tx) => {
      const s = await seeded(tx)
      const vera = await createMember(tx, s.w.org, { role: 'viewer' })
      const api = s.w.statements(vera.user)
      expect(await codes(reads(api, s))).toEqual(all(reads(api, s), 'ok'))
      expect((await api.latest({})).items).toHaveLength(1)
      expect((await api.unmatched({ page: 1, pageSize: 10 })).total).toBe(1)
      expect((await api.get({ id: s.statementId })).statement.canUndo).toBe(false)
      const calls = writes(api, s, s.w.sale)
      expect(await codes(calls)).toEqual(all(calls, 'FORBIDDEN'))
      const out = api.confirm({ lineIds: [s.lineId], expected: {} })
      await expect(out).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await assertUntouched(s)
    }))

  it('Sales is refused every read and write', () =>
    withRollback(async (tx) => {
      const s = await seeded(tx)
      const api = s.w.statements(s.w.grace.user)
      const calls = [...writes(api, s, s.w.sale), ...reads(api, s)]
      expect(await codes(calls)).toEqual(all(calls, 'FORBIDDEN'))
    }))

  it.each(['admin', 'finance'] as const)('%s can import and resolve', (role) =>
    withRollback(async (tx) => {
      const s = await seeded(tx)
      const m = await createMember(tx, s.w.org, { role })
      const api = s.w.statements(m.user)
      await expect(api.leaveLine({ lineId: s.lineId, note: 'Later on' })).resolves.toBeDefined()
      await expect(api.start(startInput(s.w.wema))).resolves.toHaveProperty('jobId')
    }),
  )
})
