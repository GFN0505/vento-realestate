import { useQueryClient } from '@tanstack/react-query'
import type { CreatePoInput, PoDetail, UpdatePoInput } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { invalidateProcurement, poPreviewQuery, poQuery } from './procurement-queries'
import { afterSend } from './use-po-send'

export type SaveIntent = 'draft' | 'send'

/** Refusals that belong on a field rather than above the buttons. */
const FIELD_OF: Record<string, string> = {
  registration_expired: 'vendor',
  vendor_archived: 'vendor',
  deliver_by_past: 'deliverBy',
}

export function fieldOfRefusal(reason: string | null | undefined): string | null {
  return (reason && FIELD_OF[reason]) || null
}

/**
 * Saves the draft (create or update), then for **Send for approval** / **Issue PO** asks the
 * rules about the server's total (with VAT): no rule issues it at once, a rule opens the shared
 * *Send for approval* sheet with **Why?**. Nothing is queued offline: money waits for a
 * connection, and what was typed stays.
 */
export type PoBase = Pick<PoDetail, 'id' | 'version'>

export type PoSaveInput = { create: CreatePoInput } | { update: UpdatePoInput }

export function usePoSave(
  onSaved: (po: PoDetail) => void,
  /** The draft being edited, its version taken once when the form opened; null for a new PO. */
  initialBase: PoBase | null,
) {
  const queryClient = useQueryClient()
  // The draft as stored. Once `create` has answered the form updates it, so a retried send
  // after a failure can never draft a second PO.
  const [base, setBase] = useState<PoBase | null>(initialBase)
  const onStored = (po: PoDetail) => setBase({ id: po.id, version: po.version })
  const [pending, setPending] = useState<SaveIntent | null>(null)
  const [error, setError] = useState<unknown>(null)
  /** A saved draft that needs **Why?** before it goes for approval. */
  const [asking, setAsking] = useState<{
    po: PoDetail
    chain: string
    blocked: string | null
  } | null>(null)

  async function save(
    intent: SaveIntent,
    build: (base: PoBase | null) => PoSaveInput | null,
  ): Promise<void> {
    const input = build(base)
    if (!input) return
    setError(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(intent)
    try {
      const po =
        'create' in input
          ? await client.projects.po.create(input.create)
          : await client.projects.po.update(input.update)
      queryClient.setQueryData(poQuery(po.id).queryKey, po)
      invalidateProcurement(queryClient)
      onStored(po)
      if (intent === 'draft') {
        toast.success(`${po.reference} saved as a draft`)
        return onSaved(po)
      }
      const preview = await queryClient.fetchQuery(
        poPreviewQuery({ type: 'purchase_order', id: po.id }, po.total),
      )
      if (preview.needed) {
        setAsking({ po, chain: preview.chain, blocked: preview.blocked })
        return
      }
      const out = await client.projects.po.send({ id: po.id, expectedVersion: po.version })
      afterSend(queryClient, out)
      onStored(out.po)
      onSaved(out.po)
    } catch (caught) {
      setError(caught)
    } finally {
      setPending(null)
    }
  }

  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<unknown>(null)

  async function sendWithReason(reason: string) {
    if (!asking) return
    setSendError(null)
    if (!connection.isOnline()) return setSendError(new Error(OFFLINE_SAVE_ERROR))
    setSending(true)
    try {
      const out = await client.projects.po.send({
        id: asking.po.id,
        expectedVersion: asking.po.version,
        reason,
      })
      afterSend(queryClient, out)
      setAsking(null)
      onSaved(out.po)
    } catch (caught) {
      setSendError(caught)
    } finally {
      setSending(false)
    }
  }

  return {
    pending,
    error,
    asking,
    sending,
    sendError,
    /** `build` turns the form into a create (no draft yet) or an update of `base`; null stops. */
    save: (intent: SaveIntent, build: Parameters<typeof save>[1]) => void save(intent, build),
    sendWithReason: (reason: string) => void sendWithReason(reason),
    /** Not now: the draft stays saved; its page offers Send for approval again. */
    stopAsking: () => {
      const saved = asking?.po
      setAsking(null)
      setSendError(null)
      if (saved) onSaved(saved)
    },
  }
}
