import type { BrandingView } from '@vento/shared'
import { LoaderCircleIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { Button } from '@/components/ui/button'
import { UnsavedChangesDialog } from '@/components/unsaved-changes-dialog'
import { useOnline } from '@/lib/connection'
import { useSaveShortcut, useUnsavedGuard } from '@/lib/use-unsaved-guard'
import { cn } from '@/lib/utils'
import { BrandingFields } from './branding-fields'
import { BRANDING_COPY } from './branding-words'
import { LogoField } from './logo-field'
import { PreviewFrame } from './preview-frame'
import { BrandingSection } from './section'
import { BRANDING_FORM_ID, type BrandingForm, useBrandingForm } from './use-branding-form'

type Props = {
  view: BrandingView
  /** Above the fields: the read-only note, or the company's "Use … branding" line. */
  notice?: ReactNode
}

/**
 * Board SetBranding: the brand's cards on the left, the live preview on the right (below on
 * phones), **Save branding** pinned to the foot of the screen on phones.
 */
export function BrandingFormLayout({ view, notice }: Props) {
  const form = useBrandingForm(view)
  const readOnly = view.company ? !view.can.editCompany : !view.can.edit
  const guard = useUnsavedGuard(form.dirty)
  useSaveShortcut(!readOnly && form.dirty && !form.pending, () => void form.save())
  return (
    <form
      id={BRANDING_FORM_ID}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void form.save()
      }}
      className={cn('flex flex-col gap-4', !readOnly && 'pb-24 md:pb-0')}
    >
      {notice}
      <div
        className={cn(
          'grid items-start gap-4',
          !readOnly && 'xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]',
        )}
      >
        <div className="@container flex min-w-0 flex-col gap-4">
          <BrandingSection title={BRANDING_COPY.logo}>
            <LogoField
              id={`${BRANDING_FORM_ID}-logoFileId`}
              uploads={form.uploads}
              logoFileId={form.values.logoFileId}
              storedUrl={view.logoUrl}
              readOnly={readOnly}
              onRemove={form.removeLogo}
              error={form.problems.logoFileId ?? null}
            />
          </BrandingSection>
          <BrandingFields form={form} readOnly={readOnly} />
        </div>
        {!readOnly && (
          <aside aria-label={BRANDING_COPY.preview} className="min-w-0 xl:sticky xl:top-4">
            <PreviewFrame values={form.values} entityId={view.company?.entityId} />
          </aside>
        )}
      </div>
      {!readOnly && <SaveBar form={form} />}
      <UnsavedChangesDialog guard={guard} title={BRANDING_COPY.discardTitle} />
    </form>
  )
}

/** The save line: inline on larger screens, a sticky bar above the tabs on phones. */
function SaveBar({ form }: { form: BrandingForm }) {
  const online = useOnline()
  return (
    <div className="max-md:fixed max-md:inset-x-0 max-md:bottom-(--tabbar-height) max-md:z-30 max-md:border-t max-md:bg-background/95 max-md:px-4 max-md:py-2">
      <div className="flex flex-col gap-3 md:flex-row-reverse md:items-center md:justify-start">
        <Button
          type="submit"
          disabled={form.pending || !online || !form.dirty || form.waitingForLogo}
          aria-busy={form.pending || undefined}
          className="max-md:h-11 max-md:w-full"
        >
          {form.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {BRANDING_COPY.save}
        </Button>
        {form.waitingForLogo && (
          <p aria-live="polite" className="text-[13px] text-muted-foreground">
            {BRANDING_COPY.waitingForLogo}
          </p>
        )}
        <div className="min-w-0 flex-1">
          <SaveErrorAlert error={form.error} />
        </div>
      </div>
    </div>
  )
}
