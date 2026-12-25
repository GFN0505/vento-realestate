import { FEATURE_KEYS, featureLabel } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Checkbox } from '@vento/ui/ui/checkbox'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { useId } from 'react'
import { ChoiceList } from '../../changes/choice-list'
import { NairaField } from '../../changes/naira-field'
import { LIMIT_LABEL, SHOWN_LIMITS } from '../../words'
import { ASK_LIMIT_TARGET, type OverrideDraft, type OverrideErrors } from './override-draft'

type Props = {
  draft: OverrideDraft
  errors: OverrideErrors
  set: (patch: Partial<OverrideDraft>) => void
  ids: { target: string; value: string; until: string }
}

/** Kind, what, value and until (spec "Add override"); Plan kinds can also set a limit. */
export function OverrideFields({ draft, errors, set, ids }: Props) {
  const isLimit = draft.target.startsWith('limit:')
  const isBudget = draft.target === 'limit:ai_budget'
  // Ask's questions a day is a number only (plan "Settled at plan time" 2): no Unlimited.
  const isAsk = draft.target === ASK_LIMIT_TARGET
  const unlimitedId = useId()
  return (
    <>
      <ChoiceList
        legend="What changes"
        columns={2}
        value={draft.kind}
        onChange={(kind) =>
          set({ kind, target: kind === 'release' && isLimit ? '' : draft.target })
        }
        choices={[
          {
            value: 'release',
            label: 'Early access',
            note: "Turns a feature on or off before it's released to them",
          },
          {
            value: 'plan',
            label: 'Their plan',
            note: 'Adds or removes a feature, or changes a limit',
          },
        ]}
      />
      <Field data-invalid={!!errors.target}>
        <FieldLabel htmlFor={ids.target}>
          {draft.kind === 'release' ? 'Feature' : 'Feature or limit'}
        </FieldLabel>
        <NativeSelect
          id={ids.target}
          value={draft.target}
          onChange={(event) => set({ target: event.target.value })}
          aria-invalid={!!errors.target}
          aria-describedby={errors.target ? `${ids.target}-error` : undefined}
        >
          <option value="">Choose…</option>
          {draft.kind === 'plan' && (
            <optgroup label="Limits">
              {SHOWN_LIMITS.map((key) => (
                <option key={key} value={`limit:${key}`}>
                  {LIMIT_LABEL[key]} limit
                </option>
              ))}
              <option value="limit:ai_budget">AI budget</option>
              <option value={ASK_LIMIT_TARGET}>Ask questions a day</option>
            </optgroup>
          )}
          <optgroup label="Features">
            {FEATURE_KEYS.map((key) => (
              <option key={key} value={key}>
                {featureLabel(key)}
              </option>
            ))}
          </optgroup>
        </NativeSelect>
        <FieldError id={`${ids.target}-error`} role="alert">
          {errors.target}
        </FieldError>
      </Field>
      {draft.target !== '' && !isLimit && (
        <ChoiceList
          legend="Value"
          columns={2}
          value={draft.on ? 'on' : 'off'}
          onChange={(value) => set({ on: value === 'on' })}
          choices={[
            { value: 'on', label: 'On' },
            { value: 'off', label: 'Off' },
          ]}
        />
      )}
      {isLimit && (
        <div className="flex flex-col gap-2.5">
          {isBudget ? (
            <NairaField
              id={ids.value}
              label="Monthly AI budget"
              value={draft.amount}
              onChange={(amount) => set({ amount })}
              error={errors.value ?? null}
              disabled={draft.unlimited}
            />
          ) : (
            <Field data-invalid={!!errors.value} className={isAsk ? 'max-w-60' : 'max-w-40'}>
              <FieldLabel htmlFor={ids.value}>{isAsk ? 'Questions a day' : 'Limit'}</FieldLabel>
              <Input
                id={ids.value}
                type="number"
                inputMode="numeric"
                min={isAsk ? 1 : 0}
                max={isAsk ? 10_000 : undefined}
                value={draft.amount}
                disabled={draft.unlimited && !isAsk}
                onChange={(event) => set({ amount: event.target.value })}
                aria-invalid={!!errors.value}
                aria-describedby={errors.value ? `${ids.value}-error` : undefined}
              />
              <FieldError id={`${ids.value}-error`} role="alert">
                {errors.value}
              </FieldError>
              {isAsk && (
                <FieldDescription>
                  Counts every person in the organization. Resets at midnight, Lagos time.
                </FieldDescription>
              )}
            </Field>
          )}
          {!isAsk && (
            <label
              htmlFor={unlimitedId}
              className="flex min-h-11 items-center gap-2.5 text-sm md:min-h-0"
            >
              <Checkbox
                id={unlimitedId}
                checked={draft.unlimited}
                onCheckedChange={(checked) => set({ unlimited: checked === true })}
              />
              Unlimited
            </label>
          )}
        </div>
      )}
      <Field data-invalid={!!errors.until} className="max-w-60">
        <FieldLabel htmlFor={ids.until}>Until</FieldLabel>
        <Input
          id={ids.until}
          type="date"
          value={draft.until}
          onChange={(event) => set({ until: event.target.value })}
          aria-invalid={!!errors.until}
          aria-describedby={errors.until ? `${ids.until}-error` : `${ids.until}-help`}
        />
        <FieldError id={`${ids.until}-error`} role="alert">
          {errors.until}
        </FieldError>
        <FieldDescription id={`${ids.until}-help`}>
          The last day it applies. Leave empty for no end date.
        </FieldDescription>
      </Field>
    </>
  )
}
