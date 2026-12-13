import { useQueryClient } from '@tanstack/react-query'
import type { SalesSettings } from '@vento/shared'
import { LoaderCircleIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { Button } from '@/components/ui/button'
import { UnsavedChangesDialog } from '@/components/unsaved-changes-dialog'
import { OFFLINE_SAVE_ERROR } from '@/lib/api-errors'
import { connection, useOnline } from '@/lib/connection'
import { errorReason } from '@/lib/error-data'
import { client } from '@/lib/orpc'
import { useSaveShortcut, useUnsavedGuard } from '@/lib/use-unsaved-guard'
import { focusFirst } from '../form-parts'
import { SALES_TOAST } from '../sales-toast'
import { salesSettingsQuery } from '../units/units-queries'
import {
  FinishField,
  SETTINGS_FORM_ID as FORM,
  GROUPS,
  Group,
  NumberField,
} from './sales-settings-fields'
import { parseSettings, SETTINGS_FIELDS, sameSettings, valuesFrom } from './sales-settings-values'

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
  useSaveShortcut(!readOnly && dirty && !pending, () => void save())

  async function save() {
    if (pending) return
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
            <NumberField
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
      <Group title="Units">
        <FinishField
          value={values.defaultFinishState}
          readOnly={readOnly}
          onChange={(v) => setValues((old) => ({ ...old, defaultFinishState: v }))}
        />
      </Group>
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
