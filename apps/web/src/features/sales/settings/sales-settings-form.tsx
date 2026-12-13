import { useQueryClient } from '@tanstack/react-query'
import type { SalesSettings } from '@vento/shared'
import { LoaderCircleIcon } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { UnsavedChangesDialog } from '@/components/unsaved-changes-dialog'
import { OFFLINE_SAVE_ERROR } from '@/lib/api-errors'
import { connection, useOnline } from '@/lib/connection'
import { errorReason } from '@/lib/error-data'
import { client } from '@/lib/orpc'
import { useSaveShortcut, useUnsavedGuard } from '@/lib/use-unsaved-guard'
import { describedBy, focusFirst, LabeledField } from '../form-parts'
import { SALES_TOAST } from '../sales-toast'
import { salesSettingsQuery } from '../units/units-queries'
import {
  parseSettings,
  SETTINGS_FIELDS,
  type SettingsKey,
  sameSettings,
  valuesFrom,
} from './sales-settings-values'

const FORM = 'sales-settings'

type FieldSpec = { label: string; hint: string; suffix: string; decimal?: boolean }

const FIELDS: Record<SettingsKey, FieldSpec> = {
  discountLimitPercent: {
    label: 'Discount limit',
    hint: 'Discounts up to this need no approval.',
    suffix: '%',
    decimal: true,
  },
  fxTolerancePercent: {
    label: 'FX rate tolerance',
    hint: 'A foreign sale whose rate is further than this from the last rate used for that currency needs approval.',
    suffix: '%',
    decimal: true,
  },
  holdHours: {
    label: 'Reservation hold',
    hint: 'How long a reservation keeps a unit for a buyer. 72 hours is 3 days.',
    suffix: 'hours',
  },
  holdLimit: {
    label: 'Holds per agent',
    hint: 'Units one person can have on hold at once, including those waiting for a discount.',
    suffix: 'units',
  },
  offerDays: {
    label: 'Offer stands for',
    hint: 'The deposit is due by the end of it. After that an unpaid offer lapses.',
    suffix: 'days',
  },
}

const GROUPS: { title: string; keys: SettingsKey[] }[] = [
  { title: 'What needs approval', keys: ['discountLimitPercent', 'fxTolerancePercent'] },
  { title: 'Holds and offers', keys: ['holdHours', 'holdLimit', 'offerDays'] },
]

/** The settings, kept as typed through every failure; one Save for all of them. */
export function SalesSettingsForm({ settings }: { settings: SalesSettings }) {
  const queryClient = useQueryClient()
  const online = useOnline()
  const [saved, setSaved] = useState(() => valuesFrom(settings))
  const [values, setValues] = useState(saved)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const readOnly = !settings.can.edit
  const dirty = !sameSettings(values, saved)
  const guard = useUnsavedGuard(dirty)
  useSaveShortcut(!readOnly && dirty, () => void save())

  async function save() {
    setError(null)
    // Always against the latest version: a refetch after "someone saved first" moves it on.
    const parsed = parseSettings(values, settings.version)
    if (!parsed.ok) {
      setProblems(parsed.problems)
      return focusFirst(FORM, SETTINGS_FIELDS, parsed.problems)
    }
    setProblems({})
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      const next = await client.sales.settings.update(parsed.input)
      queryClient.setQueryData(salesSettingsQuery().queryKey, next)
      const fresh = valuesFrom(next)
      setSaved(fresh)
      setValues(fresh)
      toast.success('Sales settings saved', SALES_TOAST)
    } catch (caught) {
      setError(caught)
      // Someone saved first: theirs is loaded; saving again puts what this person typed on top.
      if (errorReason(caught) === 'stale') void queryClient.invalidateQueries(salesSettingsQuery())
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      id={FORM}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      className="flex flex-col gap-4"
    >
      {GROUPS.map((group) => (
        <Group key={group.title} title={group.title}>
          {group.keys.map((key) => (
            <Field
              key={key}
              k={key}
              value={values[key]}
              error={problems[key]}
              readOnly={readOnly}
              onChange={(v) => setValues((old) => ({ ...old, [key]: v }))}
            />
          ))}
        </Group>
      ))}
      {readOnly ? (
        <p className="text-[13px] text-muted-foreground">
          Only owners and admins with every company can change this.
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <SaveErrorAlert error={error} />
          <Button
            type="submit"
            disabled={pending || !online || !dirty}
            aria-busy={pending || undefined}
            className="self-start max-md:h-11"
          >
            {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            Save
          </Button>
        </div>
      )}
      <UnsavedChangesDialog guard={guard} title="Discard changes to Sales settings?" />
    </form>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-4 rounded-[10px] border bg-card p-4 sm:p-6"
    >
      <h2 id={id} className="font-heading font-semibold text-[15px]">
        {title}
      </h2>
      <div className="grid gap-4 md:grid-cols-2">{children}</div>
    </section>
  )
}

type FieldProps = {
  k: SettingsKey
  value: string
  error?: string
  readOnly: boolean
  onChange: (value: string) => void
}

function Field({ k, value, error, readOnly, onChange }: FieldProps) {
  const spec = FIELDS[k]
  const id = `${FORM}-${k}`
  return (
    <LabeledField id={id} label={spec.label} hint={spec.hint} error={error} className="max-w-sm">
      <div className="relative">
        <Input
          id={id}
          name={k}
          inputMode={spec.decimal ? 'decimal' : 'numeric'}
          autoComplete="off"
          value={value}
          disabled={readOnly}
          onChange={(e) => onChange(e.target.value)}
          className="pr-16 tabular-nums"
          {...describedBy(id, error, true)}
        />
        <span
          aria-hidden
          className="-translate-y-1/2 pointer-events-none absolute top-1/2 right-3 text-muted-foreground text-sm"
        >
          {spec.suffix}
        </span>
      </div>
    </LabeledField>
  )
}
