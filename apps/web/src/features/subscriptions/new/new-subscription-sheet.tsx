import { useOnline } from '@vento/ui/lib/connection'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import { useRef } from 'react'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { FlowBody } from './flow-body'
import { FlowFooter } from './flow-footer'
import type { NewSubscriptionProps } from './new-subscription-lazy'
import { STEP_LABELS, STEPS } from './sale-values'
import { useFlow } from './use-flow'

/**
 * New subscription (board NewSubscription, stepped sheet; full screen on phones): Unit · Buyer ·
 * Price · Plan · Review, with Total, Deposit and First instalment pinned under every step, then
 * the done panel. Opened from a unit, a buyer's page, the list or ⌘K, all through the address.
 */
export function NewSubscriptionSheet(props: NewSubscriptionProps) {
  const guard: Guard = useRef(null)
  const height = useVisualViewportHeight(props.open)
  return (
    <Sheet
      open={props.open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        props.onClose()
      }}
    >
      {props.open && <Flow {...props} guard={guard} height={height} />}
    </Sheet>
  )
}

function Flow({
  guard,
  height,
  ...props
}: NewSubscriptionProps & { guard: Guard; height: number | null }) {
  const online = useOnline()
  const flow = useFlow({ unitId: props.unitId, buyerId: props.buyerId, planId: props.planId })
  const { values, sale, step, done } = flow
  const touched = flow.values !== null && (step !== 'unit' || Boolean(props.unitId)) && !done
  const discard = useDiscard(touched && step !== STEPS[0], guard, props.onClose)
  const at = STEPS.indexOf(step)
  return (
    <SheetFrame
      height={height}
      className="sm:w-[min(100vw,600px)]"
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        ;(event.currentTarget as HTMLElement)
          .querySelector<HTMLElement>('[data-slot="sheet-title"]')
          ?.focus()
      }}
      title="New subscription"
      description={done ? undefined : `Step ${at + 1} of ${STEPS.length} · ${STEP_LABELS[step]}`}
      footer={
        done ? undefined : (
          <FlowFooter
            sale={sale}
            currency={values?.currency ?? 'NGN'}
            first={at === 0}
            last={step === 'review'}
            approval={Boolean(sale?.needsApproval)}
            pending={flow.pending}
            online={online}
            onBack={flow.back}
            onCancel={discard.cancel}
            onNext={() => (step === 'review' ? void flow.create() : flow.next())}
          />
        )
      }
    >
      <FlowBody flow={flow} {...props} onSaved={discard.saved} />
      {discard.dialog}
    </SheetFrame>
  )
}
