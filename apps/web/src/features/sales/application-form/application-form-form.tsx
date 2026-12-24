import { useQueryClient } from '@tanstack/react-query'
import type { ApplicationForm } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { cn } from '@vento/ui/lib/utils'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { UnsavedChangesDialog } from '@/components/unsaved-changes-dialog'
import { ReadOnlyNote } from '@/features/settings/read-only-note'
import { client, orpc } from '@/lib/orpc'
import { useSaveShortcut, useUnsavedGuard } from '@/lib/use-unsaved-guard'
import { applicationFormQuery } from '../applications/applications-queries'
import { focusFirst } from '../form-parts'
import { SALES_TOAST } from '../sales-toast'
import { DeclarationCard, IntroCard, QuestionsCard } from './application-form-fields'
import { FORM_ID, PREVIEW_ID, SaveBar } from './application-form-save-bar'
import {
  FORM_FIELD_ORDER,
  type FormField,
  type FormValues,
  fieldProblem,
  parseForm,
  sameValues,
  valuesFrom,
} from './application-form-values'
import { FORM_COPY } from './application-form-words'
import { FormPreview } from './form-preview'
import { StalePanel } from './stale-panel'

type Props = { form: ApplicationForm; onDirty: (dirty: boolean) => void }

/**
 * One company's form (pattern: settings page; application-form.md §7): the questions, intro and
 * declaration, the live preview beside them on wide screens (below otherwise), and **Save form**
 * on a bar that stays at the bottom. Read-only without Documents edit for that company.
 */
export function ApplicationFormForm({ form, onDirty }: Props) {
  const queryClient = useQueryClient()
  const readOnly = !form.can.edit
  const [saved, setSaved] = useState(() => valuesFrom(form))
  const [values, setValues] = useState(saved)
  const [problems, setProblems] = useState<Partial<Record<FormField, string>>>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const [version, setVersion] = useState(form.version)
  // Someone saved first: their version, until this person picks theirs or keeps their own.
  const [conflict, setConflict] = useState<ApplicationForm | null>(null)
  const dirty = !readOnly && !sameValues(values, saved)
  const guard = useUnsavedGuard(dirty)
  useSaveShortcut(dirty && !pending && !conflict, () => void save())
  useEffect(() => {
    onDirty(dirty)
    return () => onDirty(false)
  }, [dirty, onDirty])

  const set = (patch: Partial<FormValues>) => {
    setValues((v) => ({ ...v, ...patch }))
    setError(null)
    setProblems((p) => {
      const next = { ...p }
      for (const key of Object.keys(patch)) delete next[key as FormField]
      return next
    })
  }
  const blur = (field: FormField) => {
    const problem = fieldProblem(field, values)
    setProblems(({ [field]: _, ...rest }) => (problem ? { ...rest, [field]: problem } : rest))
  }
  const adopt = (next: ApplicationForm) => {
    queryClient.setQueryData(applicationFormQuery(form.entityId).queryKey, next)
    // The saved form's page (what people who only read it see) is now this one.
    void queryClient.invalidateQueries({ queryKey: orpc.sales.applicationForm.preview.key() })
    const fresh = valuesFrom(next)
    setSaved(fresh)
    setValues(fresh)
    setVersion(next.version)
  }

  async function save(expectedVersion = version) {
    if (pending || readOnly) return
    setError(null)
    const parsed = parseForm(values)
    if (!parsed.ok) {
      setProblems(parsed.problems)
      return focusFirst(FORM_ID, FORM_FIELD_ORDER, parsed.problems)
    }
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      adopt(
        await client.sales.applicationForm.save({
          entityId: form.entityId,
          expectedVersion,
          ...parsed.draft,
        }),
      )
      toast.success(FORM_COPY.saved(form.companyName), SALES_TOAST)
    } catch (caught) {
      const latest =
        errorReason(caught) === 'stale'
          ? await queryClient
              .fetchQuery({ ...applicationFormQuery(form.entityId), staleTime: 0 })
              .catch(() => null)
          : null
      if (latest) setConflict(latest)
      else setError(caught)
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      id={FORM_ID}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (!conflict) void save()
      }}
      className={cn('flex flex-col gap-4', !readOnly && 'max-md:pb-24')}
    >
      {readOnly && <ReadOnlyNote>{FORM_COPY.readOnly(form.companyName)}</ReadOnlyNote>}
      <div className="grid items-start gap-4 2xl:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
        <div className="flex min-w-0 flex-col gap-4">
          <QuestionsCard
            questions={values.questions}
            readOnly={readOnly}
            onChange={(questions) => set({ questions })}
          />
          <IntroCard
            id={`${FORM_ID}-intro`}
            value={values.intro}
            error={problems.intro}
            readOnly={readOnly}
            onChange={(intro) => set({ intro })}
            onBlur={() => blur('intro')}
          />
          <DeclarationCard
            id={`${FORM_ID}-declaration`}
            value={values.declaration}
            error={problems.declaration}
            readOnly={readOnly}
            onChange={(declaration) => set({ declaration })}
            onBlur={() => blur('declaration')}
          />
          <p className="px-1 text-[13px] text-muted-foreground">
            {FORM_COPY.fixed}
            {form.updatedByName && ` ${FORM_COPY.updatedBy(form.updatedByName)}`}
          </p>
        </div>
        {/* Read-only, the preview and PDF are the saved form's. */}
        <aside
          id={PREVIEW_ID}
          aria-label={FORM_COPY.preview}
          tabIndex={-1}
          className="min-w-0 scroll-mt-[calc(var(--topbar-height)+1rem)] outline-hidden 2xl:sticky 2xl:top-4"
        >
          <FormPreview
            values={readOnly ? null : values}
            entityId={form.entityId}
            company={form.companyName}
          />
        </aside>
      </div>
      {!readOnly && (
        <SaveBar pending={pending} dirty={dirty && !conflict} error={error}>
          {conflict && (
            <StalePanel
              latest={conflict}
              mine={values}
              pending={pending}
              onTheirs={() => {
                adopt(conflict)
                setProblems({})
                setConflict(null)
              }}
              onMine={() => {
                // Only now does this draft go on top of theirs.
                setVersion(conflict.version)
                setConflict(null)
                void save(conflict.version)
              }}
            />
          )}
        </SaveBar>
      )}
      <UnsavedChangesDialog
        guard={guard}
        title={FORM_COPY.discardTitle}
        confirmLabel={FORM_COPY.discardConfirm}
      >
        {FORM_COPY.discardBody}
      </UnsavedChangesDialog>
    </form>
  )
}
