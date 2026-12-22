import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { notify } from '@/lib/notify'
import { orpc } from '@/lib/orpc'
import { DIARY_TOAST } from '../site-diary/diary-toast'
import type { PickedPhoto } from '../site-diary/form/use-photos'
import { announceFailure, saveDelivery } from './goods-outbox'
import type { GoodsData } from './goods-setup'
import type { GoodsValues, SetupPo } from './goods-values'
import { rememberSigner } from './use-goods-values'

const runner = (owner: GoodsData['owner']) =>
  import('../site-diary/runtime').then((m) => m.startRuntime(owner)).catch(() => null)

/** Kept on the phone: what was saved, so Undo gives the form it back. */
export type Kept = { clientId: string; values: GoodsValues; photos: PickedPhoto[] }

/**
 * Save delivery's three endings (slice 4): accepted → "Delivery saved" and the PO; refused → the
 * same delivery reopened in Edit and send again, with why; otherwise kept on the phone (`kept`,
 * the form's settled state). Navigation waits until the leave guard has let go (`leaving`).
 */
export function useSaveDelivery(data: GoodsData, po: SetupPo) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [kept, setKept] = useState<Kept | null>(null)
  const [leaving, setLeaving] = useState<{ refused: string } | 'po' | null>(null)
  useEffect(() => {
    if (leaving === 'po') void navigate({ to: '/purchase-orders/$poId', params: { poId: po.id } })
    else if (leaving) {
      void navigate({
        to: '/goods/new',
        search: { po: po.id, from: leaving.refused },
        replace: true,
      })
    }
  }, [leaving, navigate, po.id])

  async function save(values: GoodsValues, photos: PickedPhoto[]) {
    setPending(true)
    try {
      const run = await runner(data.owner)
      const { clientId, outcome } = await saveDelivery({
        owner: data.owner,
        po,
        values,
        photos,
        organizationName: data.organizationName,
        editing: data.editing?.entry ?? null,
        sendNow: run ? run.sendNow : null,
      })
      rememberSigner(data.owner.userId, values.signedForBy.trim())
      if (outcome === 'synced') {
        void queryClient.invalidateQueries({ queryKey: orpc.projects.key() })
        notify((toast) => toast.success('Delivery saved', DIARY_TOAST))
        setLeaving('po')
      } else if (outcome === 'refused') setLeaving({ refused: clientId })
      else setKept({ clientId, values, photos })
    } catch (error) {
      announceFailure(error)
    } finally {
      setPending(false)
    }
  }

  return { save, pending, kept, clearKept: () => setKept(null), leaving: leaving !== null }
}
