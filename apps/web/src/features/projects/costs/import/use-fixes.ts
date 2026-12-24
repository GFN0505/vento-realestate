import { useQueryClient } from '@tanstack/react-query'
import type { BoqImportRow, ProjectPhase } from '@vento/shared'
import { apiErrorMessage, errorReason } from '@vento/ui/lib/api-errors'
import { useRef, useState } from 'react'
import { isRetryable, retryDelay } from '@/features/import/send-rows'
import { client, orpc } from '@/lib/orpc'
import { importCountsQuery } from './import-queries'

type RowsPage = { items: BoqImportRow[] }
export type RowSet = Parameters<typeof client.projects.boqImport.fixRow>[0]['set']

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** A stale answer to a *retried* call: the first try got through before the line dropped. */
class AlreadyApplied extends Error {}

/** Jobs fixed in this tab: checking the rows again from Map asks first, as the fixes are lost. */
export const fixedJobs = new Set<string>()

/**
 * The preview's fixes. One call at a time, in the order made (the per-person rate limits:
 * fixRow 240 and fixSection 60 a minute); a pause (the server's retry-after when it gives one)
 * and another try on "too many requests" or a dropped connection. The row's version is read when
 * the call goes, so a second fix queued behind the first uses the first's answer. Someone else's
 * change says so and shows the latest; a stale answer to a retry (the first try got through)
 * just reads the row again.
 */
export function useImportFixes(jobId: string) {
  const queryClient = useQueryClient()
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const [pending, setPending] = useState<Set<number | string>>(new Set())
  const [problem, setProblem] = useState<string | null>(null)
  // Rows whose cells were edited here keep their inputs and Skip row, so focus never falls off
  // a control that vanished because the row became ready (UI review 1).
  const [kept, setKept] = useState<ReadonlySet<number>>(new Set())
  // A fixed row leaves "only rows that need fixing" once focus has left it, not under the cursor.
  const unsettled = useRef(false)
  const rowsKey = orpc.projects.boqImport.rows.key({ input: { jobId } })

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

  /** Resolves once the answer is on the page: true when the fix went through. */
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
        fixedJobs.add(jobId)
        return true
      } catch (error) {
        if (error instanceof AlreadyApplied) {
          // Read the row and counts again quietly: the fix is there, nothing to say.
          fixedJobs.add(jobId)
          void queryClient.invalidateQueries({ queryKey: importCountsQuery(jobId).queryKey })
        } else {
          setProblem(
            errorReason(error) === 'stale'
              ? 'Someone changed this row a moment ago. The preview shows the latest; try again.'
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

  /**
   * The row's newest version in the preview's pages (after any fix queued before this one). A
   * page not on screen may hold an older copy, so the highest version wins.
   */
  function latestVersion(rowNumber: number): number | undefined {
    let best: number | undefined
    for (const [, page] of queryClient.getQueriesData<RowsPage>({ queryKey: rowsKey })) {
      const found = page?.items.find((r) => r.rowNumber === rowNumber)
      if (found && (best === undefined || found.version > best)) best = found.version
    }
    return best
  }

  /** `keep`: a cell edit, so the row keeps its inputs once ready (focus stays in the field). */
  const fixRow = (row: BoqImportRow, set: RowSet, keep = false) =>
    run(
      row.rowNumber,
      () =>
        client.projects.boqImport.fixRow({
          jobId,
          rowNumber: row.rowNumber,
          expectedVersion: Math.max(row.version, latestVersion(row.rowNumber) ?? 0),
          set,
        }),
      ({ row: fixed, counts }) => {
        if (keep) setKept((k) => (k.has(fixed.rowNumber) ? k : new Set(k).add(fixed.rowNumber)))
        // Patch the pages in step with the server; one waiting to be read again (after a bill's
        // phase was set) stays marked, since patching would make its other rows look fresh.
        for (const query of queryClient.getQueryCache().findAll({ queryKey: rowsKey })) {
          const page = query.state.data as RowsPage | undefined
          if (!page || query.state.isInvalidated) continue
          queryClient.setQueryData<RowsPage>(query.queryKey, {
            ...page,
            items: page.items.map((r) => (r.rowNumber === fixed.rowNumber ? fixed : r)),
          })
        }
        queryClient.setQueryData(importCountsQuery(jobId).queryKey, counts)
        if (fixed.status !== 'needs_fix') unsettled.current = true
      },
    )

  const fixSection = (section: string, phase: ProjectPhase) =>
    run(
      `section:${section}`,
      () => client.projects.boqImport.fixSection({ jobId, section, phase }),
      (counts) => {
        queryClient.setQueryData(importCountsQuery(jobId).queryKey, counts)
        // Wait for the rows, so focus can move to the next row that still needs a fix.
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

  return { fixRow, fixSection, settle, kept, pending, problem }
}

export type ImportFixes = ReturnType<typeof useImportFixes>
