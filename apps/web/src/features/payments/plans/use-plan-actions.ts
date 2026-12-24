import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import type { PlanTemplateRow } from '@vento/shared'
import { OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { plansKey } from './plans-queries'
import { PLANS_COPY } from './plans-words'

const UNDO_MS = 8_000

type Plan = Pick<PlanTemplateRow, 'id' | 'name'>

const refresh = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: plansKey() })

async function guarded(job: () => Promise<void>): Promise<boolean> {
  if (!connection.isOnline()) {
    toast.error(OFFLINE_SAVE_ERROR)
    return false
  }
  try {
    await job()
    return true
  } catch (error) {
    toastApiError(error)
    return false
  }
}

async function restore(queryClient: QueryClient, plan: Plan) {
  await guarded(async () => {
    await client.sales.planTemplates.restore({ id: plan.id })
    await refresh(queryClient)
    toast.success(PLANS_COPY.restored(plan.name))
  })
}

/**
 * The ⋯ actions on a plan. Retire is reversible, so it runs at once with Undo (undo over
 * confirm); delete is permanent and asks first. The server's words say what to do when one is
 * refused ("Pick another default first.", "… is used by 33 subscriptions. Retire it instead.").
 */
export function usePlanActions() {
  const queryClient = useQueryClient()
  const [deleting, setDeleting] = useState<Plan | null>(null)
  const [pending, setPending] = useState(false)

  return {
    deleting,
    pending,
    askDelete: setDeleting,
    cancelDelete: () => setDeleting(null),
    retire: (plan: Plan) =>
      guarded(async () => {
        await client.sales.planTemplates.retire({ id: plan.id })
        await refresh(queryClient)
        toast.success(PLANS_COPY.retiredToast(plan.name), {
          duration: UNDO_MS,
          action: { label: 'Undo', onClick: () => void restore(queryClient, plan) },
        })
      }),
    restore: (plan: Plan) => restore(queryClient, plan),
    setDefault: (plan: Plan) =>
      guarded(async () => {
        await client.sales.planTemplates.setDefault({ id: plan.id })
        await refresh(queryClient)
        toast.success(PLANS_COPY.defaultSet(plan.name))
      }),
    confirmDelete: async () => {
      if (!deleting) return false
      setPending(true)
      const plan = deleting
      const done = await guarded(async () => {
        await client.sales.planTemplates.remove({ id: plan.id })
        await refresh(queryClient)
        toast.success(PLANS_COPY.deleted(plan.name))
      })
      setPending(false)
      setDeleting(null)
      return done
    },
  }
}

export type PlanActions = ReturnType<typeof usePlanActions>
