import { useQueryClient } from '@tanstack/react-query'
import type { ProjectDetail } from '@vento/shared'
import { errorReason, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { client } from '@/lib/orpc'
import { refreshProject } from '../projects-queries'

/**
 * One save from a project sheet. Input stays on any refusal. When someone saved first (`stale`,
 * naming who), **Check the latest** fetches the project and hands it to the sheet, which rebuilds
 * its baseline (and so the plan version the retry sends) and keeps what the person changed.
 */
export function useProjectSave(projectId: string) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [stale, setStale] = useState(false)
  const [refreshed, setRefreshed] = useState(false)

  async function run<T>(call: () => Promise<T>, onSaved: (value: T) => void) {
    setError(null)
    setRefreshed(false)
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return
    }
    setPending(true)
    try {
      onSaved(await call())
    } catch (caught) {
      setError(caught)
      setStale(errorReason(caught) === 'stale')
    } finally {
      setPending(false)
    }
  }

  async function checkLatest(onLatest: (latest: ProjectDetail) => void) {
    setChecking(true)
    try {
      const latest = await client.projects.get({ id: projectId })
      refreshProject(queryClient, latest)
      onLatest(latest)
      setStale(false)
      setError(null)
      setRefreshed(true)
    } catch (caught) {
      setError(caught)
    } finally {
      setChecking(false)
    }
  }

  return { pending, checking, error, stale, refreshed, run, checkLatest }
}

export type ProjectSave = ReturnType<typeof useProjectSave>
