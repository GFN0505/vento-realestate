import { useQueryClient } from '@tanstack/react-query'
import type { PriceListDetail } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { approvalPreviewQuery } from '@/features/approvals/send/approval-preview'
import { refreshApprovals } from '@/features/approvals/use-decide'
import { client } from '@/lib/orpc'
import { focusFirst } from '../form-parts'
import { SALES_TOAST } from '../sales-toast'
import { invalidateSales, PRICE_LIST_APPROVE, priceListQuery } from '../units/units-queries'
import { checkList, type ListFields, type ListProblems } from './price-list-values'

const DATE_REASONS = new Set(['past_date', 'date_taken'])
const ORDER = ['name', 'effectiveFrom']

type Options = {
  projectId: string
  formId: string
  /** The draft as last saved; null until the first save. */
  list: PriceListDetail | null
  fields: ListFields
  dirty: boolean
  /** Saved: the form's starting point and pinned version move to what was saved. */
  onSaved: (saved: PriceListDetail) => void
  onCreated: (id: string) => void
  onDone: () => void
}

/**
 * **Save draft**, **Send for approval** and **Delete draft**. Send saves first when anything
 * changed; with a rule it asks **Why?** in the shared sheet, else the list is approved at once.
 * Nothing about prices changes until the last approval; refusals stay in the sheet.
 */
export function usePriceListSave(o: Options) {
  const queryClient = useQueryClient()
  const [problems, setProblems] = useState<ListProblems>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const [asking, setAsking] = useState<{ list: PriceListDetail; chain: string } | null>(null)
  const [sendError, setSendError] = useState<unknown>(null)
  // Someone saved this draft after the sheet read it: nothing is sent until the person has seen
  // theirs (Check the latest), so a save never writes over a colleague's change unseen.
  const [stale, setStale] = useState(false)

  const refused = (caught: unknown) => {
    if (errorReason(caught) === 'stale') {
      setStale(true)
      setError(caught)
      return
    }
    if (DATE_REASONS.has(errorReason(caught) ?? '') && caught instanceof Error) {
      setProblems({ effectiveFrom: caught.message })
      focusFirst(o.formId, ORDER, { effectiveFrom: true })
    } else setError(caught)
  }

  async function save(): Promise<PriceListDetail | null> {
    setError(null)
    const checked = checkList(o.projectId, o.fields)
    if (!checked.ok) {
      setProblems(checked.problems)
      focusFirst(o.formId, [...ORDER, ...Object.keys(checked.problems)], checked.problems)
      return null
    }
    setProblems({})
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return null
    }
    try {
      const saved = o.list
        ? await client.sales.priceLists.update({
            id: o.list.id,
            expectedVersion: o.list.version,
            ...checked.body,
          })
        : await client.sales.priceLists.create({ projectId: o.projectId, ...checked.body })
      queryClient.setQueryData(priceListQuery(saved.id).queryKey, saved)
      invalidateSales(queryClient)
      o.onSaved(saved)
      if (!o.list) o.onCreated(saved.id)
      return saved
    } catch (caught) {
      refused(caught)
      return null
    }
  }

  async function send(list: PriceListDetail, reason?: string) {
    setSendError(null)
    try {
      const out = await client.sales.priceLists.send({
        id: list.id,
        expectedVersion: list.version,
        ...(reason && { reason }),
      })
      queryClient.setQueryData(priceListQuery(out.list.id).queryKey, out.list)
      invalidateSales(queryClient)
      refreshApprovals(queryClient)
      setAsking(null)
      o.onDone()
      toast.success(out.notice, SALES_TOAST)
    } catch (caught) {
      if (reason === undefined && errorReason(caught) === 'reason_required') {
        setAsking({ list, chain: '' })
      } else if (asking) setSendError(caught)
      else refused(caught)
    }
  }

  const run = async (job: () => Promise<void>) => {
    setPending(true)
    try {
      await job()
    } finally {
      setPending(false)
    }
  }

  return {
    problems,
    error,
    pending,
    stale,
    /** After Check the latest: the next save goes against the version just read. */
    caughtUp: () => {
      setStale(false)
      setError(null)
    },
    asking,
    sendError,
    stopAsking: () => {
      setAsking(null)
      setSendError(null)
    },
    saveDraft: () =>
      run(async () => {
        const saved = o.dirty || !o.list ? await save() : o.list
        if (saved) toast.success('Draft saved', SALES_TOAST)
      }),
    start: () =>
      run(async () => {
        const saved = o.dirty || !o.list ? await save() : o.list
        if (!saved) return
        const preview = await queryClient
          .fetchQuery(
            approvalPreviewQuery(PRICE_LIST_APPROVE, { type: 'price_list', id: saved.id }),
          )
          .catch(() => null)
        if (preview?.needed && preview.blocked) return setError(new Error(preview.blocked))
        if (preview?.needed) return setAsking({ list: saved, chain: preview.chain })
        await send(saved)
      }),
    send: (reason: string) => run(async () => (asking ? send(asking.list, reason) : undefined)),
    remove: (list: PriceListDetail) =>
      run(async () => {
        if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
        try {
          await client.sales.priceLists.remove({ id: list.id })
          invalidateSales(queryClient)
          o.onDone()
          toast.success(`${list.name} deleted`, SALES_TOAST)
        } catch (caught) {
          setError(caught)
        }
      }),
  }
}
