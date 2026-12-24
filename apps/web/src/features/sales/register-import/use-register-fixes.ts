import { useQueryClient } from '@tanstack/react-query'
import type { RegisterCountsOutput, RegisterRow, RegisterRowFix } from '@vento/shared'
import { apiErrorMessage, errorReason } from '@vento/ui/lib/api-errors'
import { useRef, useState } from 'react'
import { isRetryable, retryDelay } from '@/features/import/send-rows'
import { client } from '@/lib/orpc'
import { registerCountsQuery, registerRowsKey } from './register-queries'

/** A preview page, as the contract answers it. */
type RowsPage = Awaited<ReturnType<typeof client.sales.registerImport.rows>>
type GroupInput = Parameters<typeof client.sales.registerImport.fixGroup>[0]
/** A group fix without its job (each kind keeps its own key and fix). */
export type GroupFix = GroupInput extends infer G
  ? G extends unknown
    ? Omit<G, 'jobId'>
    : never
  : never

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** A stale answer to a *retried* call: the first try got through before the line dropped. */
class AlreadyApplied extends Error {}

/** Jobs fixed in this tab: checking the rows again from Map asks first, as the fixes are lost. */
export const fixedRegisterJobs = new Set<string>()

/**
 * The preview's fixes, one call at a time in the order made (fixRow and fixGroup are 60 a minute
 * each), with a pause and another try on "too many requests" or a dropped connection. The row's
 * newest version is read when the call goes, so a second fix queued behind the first uses its
 * answer. A row someone else changed says so and shows the latest.
 */
export function useRegisterFixes(jobId: string) {
  const queryClient = useQueryClient()
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const [pending, setPending] = useState<ReadonlySet<number | string>>(new Set())
  const [problem, setProblem] = useState<string | null>(null)
  // Rows fixed here keep Skip row once ready, so focus never falls off a control that vanished.
  const [kept, setKept] = useState<ReadonlySet<number>>(new Set())
  // A fixed row leaves "only rows that need fixing" once focus has left it, not under the cursor.
  const unsettled = useRef(false)
  const rowsKey = registerRowsKey(jobId)
  const countsKey = registerCountsQuery(jobId).queryKey

  function mark(key: number | string, on: boolean) {
    setPending((s) => {
      const next = new Set(s)
      if (on) next.add(key)
      else next.delete(key)
      return next
    })
  }

  async function withRetry<T>(call: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await call()
      } catch (error) {
        if (attempt > 0 && errorReason(error) === 'stale') throw new AlreadyApplied()
        if (attempt >= 3 || !isRetryable(error)) throw error
        await pause(retryDelay(error, attempt))
      }
    }
  }

  function run<T>(
    key: number | string,
    call: () => Promise<T>,
    done: (value: T) => undefined | Promise<unknown>,
  ): Promise<boolean> {
    setProblem(null)
    mark(key, true)
    const next = queue.current.then(async () => {
      try {
        await done(await withRetry(call))
        fixedRegisterJobs.add(jobId)
        return true
      } catch (error) {
        if (error instanceof AlreadyApplied) {
          fixedRegisterJobs.add(jobId)
          void queryClient.invalidateQueries({ queryKey: countsKey })
        } else {
          setProblem(
            errorReason(error) === 'stale'
              ? 'This row changed a moment ago. The preview shows the latest; try again.'
              : apiErrorMessage(error),
          )
        }
        await queryClient.invalidateQueries({ queryKey: rowsKey })
        return error instanceof AlreadyApplied
      } finally {
        mark(key, false)
      }
    })
    queue.current = next
    return next
  }

  /** The row's newest version across the preview's pages (after any fix queued before). */
  function latestVersion(rowNumber: number): number | undefined {
    let best: number | undefined
    for (const [, page] of queryClient.getQueriesData<RowsPage>({ queryKey: rowsKey })) {
      const found = page?.items.find((r) => r.rowNumber === rowNumber)
      if (found && (best === undefined || found.version > best)) best = found.version
    }
    return best
  }

  const fixRow = (row: RegisterRow, fix: RegisterRowFix) =>
    run(
      row.rowNumber,
      () =>
        client.sales.registerImport.fixRow({
          jobId,
          rowNumber: row.rowNumber,
          version: Math.max(row.version, latestVersion(row.rowNumber) ?? 0),
          fix,
        }),
      ({ row: fixed, counts }) => {
        setKept((k) => (k.has(fixed.rowNumber) ? k : new Set(k).add(fixed.rowNumber)))
        for (const query of queryClient.getQueryCache().findAll({ queryKey: rowsKey })) {
          const page = query.state.data as RowsPage | undefined
          if (!page || query.state.isInvalidated) continue
          queryClient.setQueryData<RowsPage>(query.queryKey, {
            ...page,
            items: page.items.map((r) => (r.rowNumber === fixed.rowNumber ? fixed : r)),
          })
        }
        queryClient.setQueryData(countsKey, counts)
        if (fixed.status !== 'needs_fix') unsettled.current = true
      },
    )

  /** A fix for every row of a group (a type, a block, rows with no paid-as-at date). */
  const fixGroup = (fix: GroupFix) =>
    run(
      `group:${fix.kind}:${fix.key}`,
      () => client.sales.registerImport.fixGroup({ jobId, ...fix } as GroupInput),
      (counts: RegisterCountsOutput) => {
        queryClient.setQueryData(countsKey, counts)
        return queryClient.invalidateQueries({ queryKey: rowsKey })
      },
    )

  /** Fixed rows leave the "needs fixing" list now (focus has moved off them). */
  function settle() {
    if (!unsettled.current) return
    unsettled.current = false
    void queryClient.invalidateQueries({
      queryKey: rowsKey,
      predicate: (q) => JSON.stringify(q.queryKey).includes('"needs_fix"'),
    })
  }

  return { fixRow, fixGroup, settle, kept, pending, problem }
}

export type RegisterFixes = ReturnType<typeof useRegisterFixes>
