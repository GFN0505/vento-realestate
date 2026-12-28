import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  type CloseChecklist,
  type CloseOverview,
  type LockManyInput,
  type LockManyResult,
  lockManyNotice,
  type OverviewRow,
} from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { toast } from 'sonner'
import { client, orpc } from '@/lib/orpc'
import { coversMonth, OVERVIEW_COPY, rowWhyText } from './overview-words'
import type { RowList } from './use-overview-lists'

/** A company the sheet will lock, with the list it saw. */
export type ToLock = { row: OverviewRow; list: CloseChecklist }
/** A company the sheet won't send, and why; `covered` when its lock already covers the month. */
export type NotSent = { row: OverviewRow; why: string; covered: boolean; failed: boolean }

/**
 * What Lock many will do, as the sheet freezes it (plan §7): every company that can take the
 * month with its loaded checklist, and every other company with why. Null while a checklist is
 * still loading, so the sheet never sends a company it hasn't seen.
 */
export type LockManyPlan = {
  through: string
  label: string
  /** The first day any company's lock would cover (a span starts before the month). */
  from: string
  lock: ToLock[]
  skip: NotSent[]
  /** Open (or unchecked) items across the companies to lock: the reason's label. */
  open: number
}

export function lockManyPlan(
  overview: CloseOverview,
  lists: ReadonlyMap<string, RowList>,
): LockManyPlan | null {
  const { through, label } = overview
  if (!through || !label) return null
  const lock: ToLock[] = []
  const skip: NotSent[] = []
  for (const row of overview.rows) {
    const why = rowWhyText(row, overview)
    if (why !== null || !row.next) {
      const covered = coversMonth(row, through)
      skip.push({ row, why: why ?? OVERVIEW_COPY.noneToLock, covered, failed: false })
      continue
    }
    const state = lists.get(row.entityId)
    if (state?.list) lock.push({ row, list: state.list })
    else if (state?.failed)
      skip.push({ row, why: OVERVIEW_COPY.listErrorSkip, covered: false, failed: true })
    else return null
  }
  const open = lock.reduce((n, l) => n + l.list.open, 0)
  // ISO dates sort as text: the earliest first day of any company's span.
  const from =
    [`${through.slice(0, 8)}01`, ...lock.map((l) => l.list.span.from)].sort()[0] ?? through
  return { through, label, from, lock, skip, open }
}

/** The server takes up to this many companies a call; more go in turn. */
export const LOCK_MANY_BATCH = 50

/**
 * What one call sends: each company's lock and open items as the sheet showed them, for the
 * batch starting at `start` (the first 50 by default).
 */
export function lockManyInputOf(plan: LockManyPlan, reason?: string, start = 0): LockManyInput {
  return {
    through: plan.through,
    ...(reason && { reason }),
    companies: plan.lock.slice(start, start + LOCK_MANY_BATCH).map(({ row, list }) => ({
      entityId: row.entityId,
      seenLockedThrough: row.lockedThrough,
      seenOpen: list.open,
      seenItems: list.items
        .filter((i) => i.state !== 'done')
        .map((i) => ({ key: i.key, amount: i.amount })),
    })),
  }
}

/** Every batch in turn, the results merged and the notice worked out again for the whole. */
async function lockAll(plan: LockManyPlan, reason: string | undefined): Promise<LockManyResult> {
  const results: LockManyResult['results'] = []
  let notice = ''
  for (let start = 0; start < plan.lock.length; start += LOCK_MANY_BATCH) {
    const answer = await client.accounting.close.lockMany(lockManyInputOf(plan, reason, start))
    results.push(...answer.results)
    notice = answer.notice
  }
  if (plan.lock.length <= LOCK_MANY_BATCH) return { results, notice }
  const locked = results.filter((r) => r.outcome === 'locked')
  return {
    results,
    notice: lockManyNotice(
      plan.label,
      { count: locked.length, name: locked[0]?.companyName ?? null },
      results.filter((r) => r.outcome === 'skipped').length,
    ),
  }
}

/** A whole-call refusal: the same press can be tried again, or it can't go now. */
export type LockManyRefusal = { retry: boolean; message: string }

/** Whole-call refusals that won't change by pressing again. */
const SETTLED = new Set(['company_level_required', 'not_month_end'])

/** What the sheet sends: the frozen plan and the reason, kept with the answer. */
export type LockManySend = { plan: LockManyPlan; reason?: string }

/**
 * **Lock November for 2 companies**: each company locks on its own on the server; the answer
 * lists each. Every ledger view is read again, since what's locked shows there. The notice is a
 * toast only when the sheet isn't showing the answer itself (`showing()`).
 */
export function useLockMany(on: {
  onDone: (result: LockManyResult, sent: LockManySend) => void
  onRefused: (r: LockManyRefusal) => void
  showing: () => boolean
}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ plan, reason }: LockManySend) => {
      if (!connection.isOnline()) return Promise.reject(new Error(OFFLINE_SAVE_ERROR))
      return lockAll(plan, reason)
    },
    onSuccess: (result, sent) => {
      void queryClient.invalidateQueries({ queryKey: orpc.accounting.key() })
      if (!on.showing()) {
        if (result.results.some((r) => r.outcome === 'locked')) toast.success(result.notice)
        else toast(result.notice)
      }
      on.onDone(result, sent)
    },
    onError: (error) => {
      const reason = errorReason(error)
      void queryClient.invalidateQueries({ queryKey: orpc.accounting.close.key() })
      on.onRefused({ retry: !reason || !SETTLED.has(reason), message: apiErrorMessage(error) })
    },
  })
}
