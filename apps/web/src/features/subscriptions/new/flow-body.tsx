import { Button } from '@/components/ui/button'
import { BuyerStep } from './buyer-step'
import { DonePanel } from './done-panel'
import type { NewSubscriptionProps } from './new-subscription-lazy'
import { PlanStep } from './plan-step'
import { PriceStep } from './price-step'
import { ReviewStep } from './review-step'
import { StepsNav } from './steps-nav'
import { UnitStep } from './unit-step'
import type { Flow } from './use-flow'

type Props = NewSubscriptionProps & { flow: Flow; onCancel: () => void; onSaved: () => void }

/** The current step's fields under the steps, or the done panel once it's created or sent. */
export function FlowBody({ flow, onCancel, onSaved, ...props }: Props) {
  const { d, values: v, sale, step, problems, refusal } = flow
  const here = refusal?.step === step ? refusal.message : null
  if (flow.done && d) {
    onSaved()
    return (
      <DonePanel
        out={flow.done}
        d={d}
        deposit={sale?.schedule?.totals?.deposit ?? null}
        currency={v?.currency ?? 'NGN'}
        onClose={props.onClose}
      />
    )
  }
  const loadFailed = flow.draft.isError && !d
  return (
    <>
      <StepsNav step={step} onStep={flow.setStep} />
      {loadFailed ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-[13px] text-muted-foreground">
            This unit's prices couldn't load. Check your connection and try again.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void flow.draft.refetch()}
            className="max-md:h-11"
          >
            Try again
          </Button>
        </div>
      ) : step === 'unit' ? (
        <UnitStep
          unitId={props.unitId}
          d={d}
          loading={flow.draft.isLoading}
          projectId={props.projectId}
          onPick={(unit) => props.onPick({ unit })}
          blocked={flow.blocked ?? here}
          error={problems.unit}
        />
      ) : step === 'buyer' ? (
        <BuyerStep
          buyerId={props.buyerId}
          d={d}
          loading={flow.draft.isFetching}
          contractNgn={sale?.lines?.contractPriceNgn ?? null}
          onPick={(buyer) => props.onPick({ buyer })}
          blocked={flow.blocked ?? here}
          error={problems.buyer}
        />
      ) : !d || !v || !sale ? null : step === 'price' ? (
        <PriceStep d={d} v={v} sale={sale} set={flow.set} problems={problems} refusal={here} />
      ) : step === 'plan' ? (
        <PlanStep d={d} v={v} sale={sale} set={flow.set} problems={problems} refusal={here} />
      ) : (
        <ReviewStep
          d={d}
          v={v}
          sale={sale}
          set={flow.set}
          problems={problems}
          refusal={here}
          onEdit={flow.setStep}
        />
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onCancel}
        className="mt-auto self-start text-muted-foreground max-md:h-11"
      >
        Cancel
      </Button>
    </>
  )
}
