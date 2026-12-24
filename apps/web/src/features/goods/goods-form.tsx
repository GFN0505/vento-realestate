import { MAX_DELIVERY_PHOTOS } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useUnsavedGuard } from '@/lib/use-unsaved-guard'
import { focusFirstInvalid } from '../site-diary/form/focus-invalid'
import { PhotosField } from '../site-diary/form/photos-field'
import { usePhotos } from '../site-diary/form/use-photos'
import type { PreparedPhoto } from '../site-diary/photos/prepare'
import { GoodsLine } from './goods-line'
import { GoodsSettled } from './goods-settled'
import type { GoodsData } from './goods-setup'
import { TextField } from './goods-text-field'
import { type GoodsValues, leftMilli, newGoodsValues, type SetupPo } from './goods-values'
import { useGoodsValues } from './use-goods-values'
import { useSaveDelivery } from './use-save-delivery'

const UnsavedChangesDialog = lazy(() =>
  import('@/components/unsaved-changes-dialog').then((m) => ({ default: m.UnsavedChangesDialog })),
)

const PHOTO_WORDS = {
  id: 'goods-photos',
  label: 'Photo of delivery note',
  hint: 'At least one photo: the signed delivery note, and anything turned away. Photos are compressed to save data.',
  alt: (n: number) => `Delivery note ${n}`,
  location: false,
}

type Props = {
  data: GoodsData
  po: SetupPo
  initial: GoodsValues
  initialPhotos: readonly PreparedPhoto[]
  /** Accepted waiting on this phone per PO line, in thousandths. */
  queued: ReadonlyMap<string, number>
  /** Edit and send again: the refused delivery this one replaces. */
  replaces: string | null
}

/** Receive goods (boards GoodsReceived, GoodsReceivedMobile): every line pre-filled, one Save. */
export function GoodsForm({ data, po, initial, initialPhotos, queued, replaces }: Props) {
  const online = useOnline()
  const photos = usePhotos(() => null, {
    max: MAX_DELIVERY_PHOTOS,
    tooMany: `Add up to ${MAX_DELIVERY_PHOTOS} photos of the delivery note.`,
    initial: initialPhotos,
  })
  const ready = photos.photos.filter((p) => p.prepared).length
  const form = useGoodsValues(po, initial, queued, ready, replaces !== null)
  const saving = useSaveDelivery(data, po)
  const { pending, kept } = saving
  const [refused, setRefused] = useState(0)
  const formRef = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (refused > 0) focusFirstInvalid(formRef.current)
  }, [refused])
  const dirty = form.dirty || photos.photos.length !== initialPhotos.length
  const guard = useUnsavedGuard(dirty && !pending && !saving.leaving && !kept)

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (pending || photos.preparing || photos.failed) return
    form.submit()
    if (Object.keys(form.problems).length > 0) return setRefused((n) => n + 1)
    void saving.save(form.values, photos.photos)
  }

  if (kept) {
    return (
      <GoodsSettled
        owner={data.owner}
        po={po}
        clientId={kept.clientId}
        onUndo={() => {
          form.reset(kept.values, false)
          photos.replace(kept.photos)
          saving.clearKept()
        }}
        onAnother={() => {
          // `queued` is the live outbox: it already counts the delivery just kept.
          form.reset(newGoodsValues(po, kept.values.signedForBy, queued))
          photos.replace([])
          saving.clearKept()
        }}
      />
    )
  }

  const saveLabel = pending
    ? 'Saving…'
    : photos.preparing
      ? 'Preparing photos…'
      : online
        ? 'Save delivery'
        : 'Save delivery (offline)'
  const lineProblems = (i: number) => ({
    accepted: form.shown(`lines.${i}.accepted`),
    rejected: form.shown(`lines.${i}.rejected`),
    rejectReason: form.shown(`lines.${i}.rejectReason`),
    rejectNote: form.shown(`lines.${i}.rejectNote`),
  })
  const nothing = form.shown('form')

  return (
    <form ref={formRef} noValidate onSubmit={submit} className="flex flex-col gap-6">
      <section aria-labelledby="goods-lines" className="flex flex-col gap-3">
        <h2 id="goods-lines" className="font-heading font-semibold text-base">
          What arrived
        </h2>
        <ul className="flex flex-col gap-3">
          {form.values.lines.map((value, i) => {
            const line = po.lines[i]
            if (!line) return null
            return (
              <GoodsLine
                key={line.id}
                index={i}
                line={line}
                value={value}
                left={leftMilli(line, queued)}
                queued={queued.get(line.id) ?? 0}
                problems={lineProblems(i)}
                onChange={(patch) => form.setLine(i, patch)}
                onBlur={(field) => form.blur(`lines.${i}.${field}`)}
              />
            )
          })}
        </ul>
        <p role="alert" className="text-destructive text-xs empty:hidden">
          {nothing}
        </p>
      </section>
      <TextField
        form={form}
        name="deliveryNoteNumber"
        label="Delivery note number"
        optional
        input={{
          autoCapitalize: 'characters',
          spellCheck: false,
          placeholder: 'e.g. BUA-DN-77120',
        }}
      />
      <PhotosField photos={photos} words={PHOTO_WORDS} error={form.shown('photos')} />
      <TextField
        form={form}
        name="signedForBy"
        label="Signed for by"
        input={{ autoComplete: 'name', autoCapitalize: 'words' }}
      />
      <div aria-hidden className="h-16 md:hidden" />
      <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-3 backdrop-blur-sm md:static md:border-0 md:bg-transparent md:p-0 md:backdrop-blur-none">
        <Button
          type="submit"
          disabled={pending || photos.preparing || photos.failed}
          aria-busy={pending || undefined}
          className="h-[52px] w-full rounded-xl text-base md:h-11 md:w-auto md:px-6 md:text-sm"
        >
          {saveLabel}
        </Button>
      </div>
      {guard.asking && (
        <Suspense fallback={null}>
          <UnsavedChangesDialog guard={guard} title="Discard this delivery?">
            It hasn't been saved, on this phone or online.
          </UnsavedChangesDialog>
        </Suspense>
      )}
    </form>
  )
}
