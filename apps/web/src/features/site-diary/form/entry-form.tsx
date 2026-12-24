import type { DiarySetup } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { useOnline } from '@vento/ui/lib/connection'
import { todayInLagos } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useUnsavedGuard } from '@/lib/use-unsaved-guard'
import { useLocation } from '../location/use-location'
import type { Owner } from '../outbox/types'
import { DateField } from './date-field'
import { DelayField } from './delay-field'
import { type EntryFormValues, entryResolver, lastWorkers, newEntryValues } from './entry-values'
import { focusFirstInvalid } from './focus-invalid'
import { IssueField } from './issue-field'
import { PhotosField } from './photos-field'
import { lastArea } from './remember'
import { announceFailure, announceSave, saveDiaryEntry } from './save-entry'
import { usePhotos } from './use-photos'
import { WhereField } from './where-field'
import { WorkField } from './work-field'
import { WorkersField } from './workers-field'

type Props = {
  setup: DiarySetup
  owner: Owner
  initial: EntryFormValues
  /** The page's heading line under "New diary entry" follows the choice. */
  onWhereChange: (projectName: string, areaName: string | null) => void
}

// Only when someone leaves with changes: its dialog code stays out of the form's first load.
const UnsavedChangesDialog = lazy(() =>
  import('@/components/unsaved-changes-dialog').then((m) => ({ default: m.UnsavedChangesDialog })),
)

const runner = (owner: Owner) =>
  import('../runtime').then((m) => m.startRuntime(owner)).catch(() => null)

/** New diary entry (board SiteDiaryMobile): every field pre-filled, one Save. */
export function EntryForm({ setup, owner, initial, onWhereChange }: Props) {
  const online = useOnline()
  const location = useLocation()
  const photos = usePhotos(location.freshFix)
  const [workersTouched, setWorkersTouched] = useState(false)
  const form = useForm<EntryFormValues>({
    resolver: entryResolver,
    defaultValues: initial,
    // Focus follows the page's order instead (focus-invalid.ts).
    shouldFocusError: false,
  })
  const formRef = useRef<HTMLFormElement>(null)
  const [refused, setRefused] = useState(0)
  // After the refused save has rendered its errors (the date's picker included).
  useEffect(() => {
    if (refused > 0) focusFirstInvalid(formRef.current)
  }, [refused])
  const projectId = form.watch('projectId')
  const areaId = form.watch('areaId')
  const project = setup.projects.find((p) => p.id === projectId)
  const dirty = form.formState.isDirty || photos.photos.length > 0
  const guard = useUnsavedGuard(dirty && !form.formState.isSubmitting)
  const today = todayInLagos()

  const nameOf = (id: string) => project?.areas.find((a) => a.id === id)?.name ?? null

  function pickArea(id: string, inProject = project) {
    form.setValue('areaId', id, { shouldDirty: true })
    if (!workersTouched) form.setValue('workers', lastWorkers(inProject, id)?.workers ?? 0)
    onWhereChange(inProject?.name ?? '', inProject?.areas.find((a) => a.id === id)?.name ?? null)
  }

  function pickProject(id: string) {
    const next = setup.projects.find((p) => p.id === id)
    form.setValue('projectId', id, { shouldDirty: true })
    const remembered = lastArea(owner.userId, id) ?? ''
    pickArea(next?.areas.some((a) => a.id === remembered) ? remembered : '', next)
  }

  async function save(values: EntryFormValues) {
    const saved = photos.photos
    const label = { projectName: project?.name ?? '', areaName: nameOf(values.areaId) }
    const run = await runner(owner)
    try {
      const result = await saveDiaryEntry({
        owner,
        values,
        photos: saved,
        fix: location.freshFix(),
        label,
        sendNow: run ? run.sendNow : null,
      })
      const fresh = {
        ...newEntryValues({ project, areaId: values.areaId, today }),
        workers: values.workers,
      }
      form.reset(fresh)
      photos.replace([])
      setWorkersTouched(false)
      window.scrollTo({ top: 0, behavior: 'smooth' })
      announceSave(result, () => {
        form.reset(values, { keepDefaultValues: true })
        photos.replace(saved)
      })
    } catch {
      announceFailure()
    }
  }

  const pending = form.formState.isSubmitting
  const saveLabel = pending
    ? 'Saving…'
    : photos.preparing
      ? 'Preparing photos…'
      : online
        ? 'Save entry'
        : 'Save entry (offline)'

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={form.handleSubmit(save, () => setRefused((n) => n + 1))}
      className="flex flex-col gap-6"
    >
      {setup.projects.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="diary-project" className="font-semibold text-[13px]">
            Project
          </label>
          <NativeSelect
            id="diary-project"
            value={projectId}
            onChange={(e) => pickProject(e.target.value)}
          >
            {setup.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </NativeSelect>
        </div>
      )}
      <WhereField
        areas={project?.areas ?? []}
        value={areaId}
        onChange={pickArea}
        location={location}
      />
      <WorkField form={form} phrases={setup.phrases} />
      <WorkersField
        form={form}
        last={lastWorkers(project, areaId)}
        today={today}
        onTouched={() => setWorkersTouched(true)}
      />
      <DelayField form={form} />
      <PhotosField photos={photos} />
      <IssueField form={form} photos={photos.photos} />
      <DateField form={form} today={today} />
      <div aria-hidden className="h-16 md:hidden" />
      <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-3 backdrop-blur-sm md:static md:border-0 md:bg-transparent md:p-0 md:backdrop-blur-none">
        <Button
          type="submit"
          // A photo that couldn't be prepared is tried again or removed first: never dropped.
          disabled={pending || photos.preparing || photos.failed}
          aria-busy={pending || undefined}
          className="h-[52px] w-full rounded-xl text-base md:h-11 md:w-auto md:px-6 md:text-sm"
        >
          {saveLabel}
        </Button>
      </div>
      {guard.asking && (
        <Suspense fallback={null}>
          <UnsavedChangesDialog guard={guard} title="Discard this diary entry?">
            It hasn't been saved, on this phone or online.
          </UnsavedChangesDialog>
        </Suspense>
      )}
    </form>
  )
}
