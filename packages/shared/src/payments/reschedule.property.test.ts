import { describe, expect, it } from 'vitest'
import { addDays } from '../projects/days'
import { type AllocatableRow, allocate } from './allocate'
import { addMonthsKeepDay } from './dates'
import { buildReschedule, rescheduleDigest } from './reschedule'
import type { RescheduleLine, RescheduleResult } from './reschedule-schema'
import { buildSchedule } from './schedule'
import { scheduleInput } from './schedule-schema'

// Property tests (Sales slice 8 plan §8): 10,000 seeded sales built with `buildSchedule` (NGN and
// GBP, prices log-spread, 0–2 charges with either due, 1–60 months), paid by random receipts
// allocated oldest first with `allocate`, some then reversed (holes and part-paid rows), then
// rescheduled over 1–60 months from a date within 12 months. Every expected figure is worked out
// again here in integer kobo or pence (BigInt), independently of decimal.js.

/** mulberry32: the same "random" cases every run. */
function seeded(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Rng = () => number
const int = (rng: Rng, min: number, max: number) => min + Math.floor(rng() * (max - min + 1))
const text = (k: bigint) => `${k / 100n}.${String(k % 100n).padStart(2, '0')}`
const kobo = (amount: string) => BigInt(amount.replace('.', ''))
const sumK = (amounts: readonly string[]) => amounts.reduce((s, a) => s + kobo(a), 0n)
/** A random amount from 1 to `max` kobo, skewed small so part payments come up often. */
const upTo = (rng: Rng, max: bigint) =>
  1n + (max * BigInt(int(rng, 0, 1_000_000) ** 2)) / 10n ** 12n

/** Up to 10^12 kobo (₦10bn), log-spread so small prices (and the refusals) come up too. */
function priceKobo(rng: Rng): bigint {
  const digits = int(rng, 3, 12)
  const high = BigInt(int(rng, 0, 999_999))
  const low = BigInt(int(rng, 0, 999_999))
  const k = ((high * 1_000_000n + low) % 10n ** BigInt(digits)) + 1n
  return k > 1_000_000_000_000n ? 1_000_000_000_000n : k
}

const chargeOf = (rng: Rng, i: number) => ({
  label: i === 0 ? 'Legal fee' : 'Survey fee',
  amount: text(BigInt(int(rng, 1, 50_000_000))),
  due: rng() < 0.5 ? 'with_deposit' : 'with_last_instalment',
})

/** A sale's live rows as built at sale time, or null when the schedule itself refuses. */
function saleLines(rng: Rng): { lines: RescheduleLine[]; currency: 'NGN' | 'GBP' } | null {
  const charges = Array.from({ length: int(rng, 0, 2) }, (_, i) => chargeOf(rng, i))
  const months = int(rng, 1, 60)
  const input = scheduleInput.parse({
    contractPrice: text(priceKobo(rng)),
    currency: rng() < 0.5 ? 'NGN' : 'GBP',
    depositMinPercent: '10',
    maxMonths: months,
    deposit: { by: 'percent', percent: String(int(rng, 10, 90)) },
    months,
    depositDueOn: '2027-01-31',
    charges,
  })
  const built = buildSchedule(input)
  if (built.errors.length > 0) return null
  const lines = built.rows.map((r): RescheduleLine => {
    const charge = r.chargeIndex === null ? null : input.charges[r.chargeIndex]
    return {
      id: `row-${r.position}`,
      position: r.position,
      kind: r.kind,
      instalmentNumber: r.instalmentNumber,
      chargeId: charge ? `charge-${r.chargeIndex}` : null,
      chargeDue: charge ? charge.due : null,
      label: r.label,
      dueOn: r.dueOn,
      amount: r.amount,
      paid: '0.00',
    }
  })
  return { lines, currency: input.currency === 'NGN' ? 'NGN' : 'GBP' }
}

/**
 * What the next receipt pays: usually the deposit with its charges first (as a sale starts), then
 * whole rows or a random figure (part payments, overpayment), so both shapes come up.
 */
function receiptAmount(rng: Rng, rows: AllocatableRow[], first: boolean, total: bigint): bigint {
  const due = allocate(rows, text(total)).lines
  if (first && rng() < 0.8) {
    const day = due[0]?.dueOn
    return sumK(due.filter((l) => l.dueOn === day).map((l) => l.amount)) || 1n
  }
  if (rng() < 0.4) return sumK(due.slice(0, int(rng, 1, 3)).map((l) => l.amount)) || 1n
  return upTo(rng, total)
}

/** 0–6 receipts allocated oldest first, then about one in six reversed. */
function pay(rng: Rng, lines: RescheduleLine[]): RescheduleLine[] {
  const total = sumK(lines.map((l) => l.amount))
  const paid = new Map(lines.map((l) => [l.id, 0n]))
  const receipts: { rows: Map<string, bigint>; reversed: boolean }[] = []
  for (let n = int(rng, 0, 6); n > 0; n--) {
    const rows: AllocatableRow[] = lines.map((l) => ({
      ...l,
      paid: text(paid.get(l.id) ?? 0n),
      voided: false,
    }))
    const a = allocate(rows, text(receiptAmount(rng, rows, receipts.length === 0, total)))
    const mine = new Map(a.lines.map((x) => [x.scheduleRowId, kobo(x.amount)]))
    for (const [id, k] of mine) paid.set(id, (paid.get(id) ?? 0n) + k)
    receipts.push({ rows: mine, reversed: rng() < 1 / 6 })
  }
  const counted = new Map(lines.map((l) => [l.id, 0n]))
  for (const r of receipts.filter((x) => !x.reversed)) {
    for (const [id, k] of r.rows) counted.set(id, (counted.get(id) ?? 0n) + k)
  }
  return lines.map((l) => ({ ...l, paid: text(counted.get(l.id) ?? 0n) }))
}

const owingK = (l: RescheduleLine) => kobo(l.amount) - kobo(l.paid)

function expectedRefusal(lines: RescheduleLine[]) {
  const open = lines.filter((l) => owingK(l) > 0n)
  if (open.length === 0) return 'nothing_left'
  if (open.every((l) => l.kind === 'charge')) return 'only_charges_left'
  if (open.some((l) => l.kind === 'deposit')) return 'deposit_unpaid'
  return null
}

/** regular = ⌈spread ÷ N⌉ in whole units (the spread itself for 1 month); last = what's left. */
function expectedSplit(spread: bigint, n: number) {
  if (n === 1) return { regular: spread, last: spread }
  const unit = 100n * BigInt(n)
  const regular = ((spread + unit - 1n) / unit) * 100n
  return { regular, last: spread - regular * BigInt(n - 1) }
}

/** The day-of-month rule, worked out with Date.UTC rather than `addMonthsKeepDay`. */
function monthly(first: string, k: number): string {
  const [y, m, d] = first.split('-').map((p) => Number.parseInt(p, 10)) as [number, number, number]
  const index = y * 12 + (m - 1) + k
  const year = Math.floor(index / 12)
  const month = index % 12
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, days)).padStart(2, '0')}`
}

type Checked = { lines: RescheduleLine[]; months: number; nextDueOn: string; r: RescheduleResult }

function checkBuilt({ lines, months, nextDueOn, r }: Checked, at: string): void {
  const rows = r.rows
  const parts = rows.filter((x) => x.part)
  const fresh = rows.filter((x) => !x.part)
  const kept = lines.filter((l) => owingK(l) === 0n)
  const partLines = lines.filter((l) => owingK(l) > 0n && kobo(l.paid) > 0n)
  const balance = lines.reduce((s, l) => s + owingK(l), 0n)
  const total = sumK(lines.map((l) => l.amount))

  // The balance and the contract total never change.
  expect(sumK(fresh.map((x) => x.amount)), at).toBe(balance)
  expect(sumK(parts.map((x) => x.amount)), at).toBe(sumK(partLines.map((l) => l.paid)))
  expect(sumK([...kept.map((l) => l.amount), ...rows.map((x) => x.amount)]), at).toBe(total)
  expect(r.totals?.balance, at).toBe(text(balance))

  // Carried charges: with the deposit → next due date; with the last → the new last date.
  const lastDueOn = monthly(nextDueOn, months - 1)
  for (const x of fresh.filter((y) => y.kind === 'charge')) {
    const due = lines.find((l) => l.chargeId === x.chargeId)?.chargeDue
    expect(x.dueOn, `${at}: ${x.label}`).toBe(due === 'with_deposit' ? nextDueOn : lastDueOn)
  }

  // Each part row copies its source row, and points at it.
  expect(
    parts.map((x) => [x.splitFromRowId, x.kind, x.instalmentNumber, x.chargeId, x.label, x.dueOn]),
    at,
  ).toEqual(partLines.map((l) => [l.id, l.kind, l.instalmentNumber, l.chargeId, l.label, l.dueOn]))

  // Each charge's live rows add up to its amount.
  const live = [...kept, ...rows]
  for (const c of new Set(lines.flatMap((l) => (l.chargeId ? [l.chargeId] : [])))) {
    const amount = lines.filter((l) => l.chargeId === c).reduce((s, l) => s + kobo(l.amount), 0n)
    expect(sumK(live.filter((x) => x.chargeId === c).map((x) => x.amount)), at).toBe(amount)
  }

  // Whole units but the last; 0 < last ≤ regular; exactly as worked out here.
  const inst = fresh.filter((x) => x.kind === 'instalment').map((x) => kobo(x.amount))
  const carried = lines.filter((l) => l.kind === 'charge').reduce((s, l) => s + owingK(l), 0n)
  const { regular, last } = expectedSplit(balance - carried, months)
  expect(inst, at).toHaveLength(months)
  for (const x of inst.slice(0, -1)) expect([x, x % 100n], at).toEqual([regular, 0n])
  expect(inst.at(-1), at).toBe(last)
  expect(last > 0n && last <= regular, at).toBe(true)

  // Monthly from the next due date with the month-end rule; numbers on from the highest kept.
  const instRows = fresh.filter((x) => x.kind === 'instalment')
  expect(
    instRows.map((x) => x.dueOn),
    at,
  ).toEqual(instRows.map((_, k) => monthly(nextDueOn, k)))
  const stays = [...kept, ...partLines].filter((l) => l.kind === 'instalment')
  const start = Math.max(0, ...stays.map((l) => l.instalmentNumber ?? 0)) + 1
  expect(
    instRows.map((x) => x.instalmentNumber),
    at,
  ).toEqual(instRows.map((_, k) => start + k))
}

function checkDigest(c: Checked, rng: Rng, at: string): void {
  expect(c.r.digest, at).toBe(rescheduleDigest(c.r.rows))
  const i = int(rng, 0, c.r.rows.length - 1)
  const changed = c.r.rows.map((x, j) =>
    j === i ? { ...x, amount: text(kobo(x.amount) + 1n) } : x,
  )
  expect(rescheduleDigest(changed), at).not.toBe(c.r.digest)
}

describe('buildReschedule properties (10,000 seeded cases)', () => {
  it('keeps the balance and contract total to the kobo or penny, and rounds as the schedule does', () => {
    const rng = seeded(20261220)
    const seen = {
      built: 0,
      nothing_left: 0,
      only_charges_left: 0,
      deposit_unpaid: 0,
      tooSmall: 0,
      parts: 0,
      noParts: 0,
      carried: 0,
      foreign: 0,
    }
    for (let i = 0; i < 10_000; i++) {
      const sale = saleLines(rng)
      if (!sale) continue
      const lines = pay(rng, sale.lines)
      const today = addMonthsKeepDay('2027-01-31', int(rng, 0, 30))
      const nextDueOn = addDays(today, int(rng, 0, 365))
      const months = int(rng, 1, 60)
      const args = { lines, currency: sale.currency, ngnRate: '1960', months, nextDueOn, today }
      const r = buildReschedule(args)
      const at = `case ${i}`
      const refusal = expectedRefusal(lines)
      expect(r.refusal, at).toBe(refusal)
      if (refusal) {
        seen[refusal]++
        continue
      }
      const balance = lines.reduce((s, l) => s + owingK(l), 0n)
      const carried = lines.filter((l) => l.kind === 'charge').reduce((s, l) => s + owingK(l), 0n)
      if (expectedSplit(balance - carried, months).last <= 0n) {
        expect(
          r.errors.map((e) => e.field),
          at,
        ).toEqual(['months'])
        seen.tooSmall++
        continue
      }
      expect(r.errors, at).toEqual([])
      const c = { lines, months, nextDueOn, r }
      checkBuilt(c, at)
      expect(buildReschedule(args).digest, at).toBe(r.digest)
      checkDigest(c, rng, at)
      seen.built++
      if (r.rows.some((x) => x.part)) seen.parts++
      else seen.noParts++
      if (carried > 0n) seen.carried++
      if (sale.currency === 'GBP') seen.foreign++
    }
    // The generator reaches every branch, so the properties above aren't vacuous.
    for (const [k, v] of Object.entries(seen)) expect(v, k).toBeGreaterThan(20)
  }, 120_000)

  it('builds 60 months in under 50 ms (median of 21)', () => {
    const lines: RescheduleLine[] = Array.from({ length: 61 }, (_, k) => ({
      id: `row-${k + 1}`,
      position: k + 1,
      kind: k === 0 ? 'deposit' : 'instalment',
      instalmentNumber: k === 0 ? null : k,
      chargeId: null,
      chargeDue: null,
      label: k === 0 ? 'Deposit' : `Instalment ${k}`,
      dueOn: addMonthsKeepDay('2027-01-31', k),
      amount: '1234567.89',
      paid: k < 3 ? '1234567.89' : k === 3 ? '1000.00' : '0.00',
    }))
    const times: number[] = []
    for (let i = 0; i < 21; i++) {
      const t0 = performance.now()
      const r = buildReschedule({
        lines,
        currency: 'GBP',
        ngnRate: '1960',
        months: 60,
        nextDueOn: '2027-04-30',
        today: '2027-04-01',
      })
      times.push(performance.now() - t0)
      expect(r.rows).toHaveLength(61)
    }
    times.sort((a, b) => a - b)
    expect(times[10]).toBeLessThan(50)
  })
})
