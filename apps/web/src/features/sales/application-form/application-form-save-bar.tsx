import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { FORM_COPY } from './application-form-words'

export const FORM_ID = 'application-form'
export const PREVIEW_ID = 'application-form-preview'

/**
 * **Save form**, always in reach: above the tabs on phones, at the foot of the window on larger
 * screens. **Preview** jumps down to the preview while it sits below the fields (under 2xl).
 * `children` is what someone else saved meanwhile, right above the button that settles it.
 */
export function SaveBar({
  pending,
  dirty,
  error,
  children,
}: {
  pending: boolean
  dirty: boolean
  error: unknown
  children?: ReactNode
}) {
  const online = useOnline()
  return (
    <div className="z-30 border-t bg-background/95 max-md:fixed max-md:inset-x-0 max-md:bottom-(--tabbar-height) max-md:px-4 max-md:py-2 md:sticky md:bottom-0 md:py-3">
      <div className="flex flex-col gap-3">
        {children}
        <div className="flex flex-col gap-3 md:flex-row-reverse md:items-center">
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                const preview = document.getElementById(PREVIEW_ID)
                preview?.scrollIntoView({ block: 'start' })
                preview?.focus({ preventScroll: true })
              }}
              className="max-md:h-11 2xl:hidden"
            >
              {FORM_COPY.preview}
            </Button>
            <Button
              type="submit"
              form={FORM_ID}
              disabled={pending || !online || !dirty}
              aria-busy={pending || undefined}
              className="max-md:h-11 max-md:flex-1"
            >
              {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              {FORM_COPY.save}
            </Button>
          </div>
          <div className="min-w-0 flex-1">
            <SaveErrorAlert error={error} />
          </div>
        </div>
      </div>
    </div>
  )
}
