import { useQueryClient } from '@tanstack/react-query'
import type { BrandingView } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { focusFirst } from '@/features/sales/form-parts'
import { client } from '@/lib/orpc'
import { useFileUpload } from '@/lib/upload/use-file-upload'
import { brandingKey } from './branding-queries'
import {
  type BrandingValues,
  FIELD_ORDER,
  fieldProblem,
  parseBranding,
  sameValues,
  type TextKey,
  valuesFrom,
} from './branding-values'
import { BRANDING_COPY } from './branding-words'

export const BRANDING_FORM_ID = 'branding'

/**
 * The brand this form starts from: the organization's, or a company's own. A company still on
 * the organization's starts from its colours and contact details (defaults over settings), but
 * not its logo: its own branding usually means its own logo.
 */
export function brandOf(view: BrandingView) {
  if (!view.company) return view.organization
  if (view.company.brand) return view.company.brand
  return view.organization && { ...view.organization, logoFileId: null }
}

/**
 * The Branding form's state: values as typed (kept through every failure), problems shown on
 * blur and on save, the logo's upload, and the save itself.
 */
export function useBrandingForm(view: BrandingView) {
  const queryClient = useQueryClient()
  const uploads = useFileUpload({ purpose: 'brand_logo' })
  // A company taking on its own branding has nothing saved yet: saving is the change.
  const [saved, setSaved] = useState<BrandingValues | null>(() =>
    view.company && !view.company.brand ? null : valuesFrom(brandOf(view)),
  )
  const [values, setValues] = useState(() => valuesFrom(brandOf(view)))
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)

  // A logo that has finished uploading becomes the one the form saves.
  const doneId = uploads.done.at(-1)?.fileId ?? null
  useEffect(() => {
    if (doneId) setValues((v) => ({ ...v, logoFileId: doneId }))
  }, [doneId])

  const set = (key: TextKey, value: string) => {
    setValues((v) => ({ ...v, [key]: value }))
    if (problems[key]) setProblems(({ [key]: _, ...rest }) => rest)
  }
  const blur = (key: TextKey) => {
    const problem = fieldProblem(key, values[key])
    setProblems(({ [key]: _, ...rest }) => (problem ? { ...rest, [key]: problem } : rest))
  }

  async function save() {
    if (pending) return
    setError(null)
    const parsed = parseBranding(values)
    if (!parsed.ok) {
      setProblems(parsed.problems)
      return focusFirst(BRANDING_FORM_ID, FIELD_ORDER, parsed.problems)
    }
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      const next = view.company
        ? await client.branding.saveCompany({
            entityId: view.company.entityId,
            mode: 'own',
            expectedVersion: view.company.brand?.version ?? 0,
            ...parsed.input,
          })
        : await client.branding.save({
            expectedVersion: view.organization?.version ?? 0,
            ...parsed.input,
          })
      const fresh = valuesFrom(brandOf(next))
      setSaved(fresh)
      setValues(fresh)
      uploads.reset()
      await queryClient.invalidateQueries({ queryKey: brandingKey() })
      toast.success(BRANDING_COPY.saved)
    } catch (caught) {
      const reason = errorReason(caught)
      if (reason === 'logo_invalid' || reason === 'file_unavailable') {
        const message = caught instanceof Error ? caught.message : BRANDING_COPY.logoHint
        setProblems((p) => ({ ...p, logoFileId: message }))
        focusFirst(BRANDING_FORM_ID, FIELD_ORDER, { logoFileId: message })
      } else if (reason === 'colour_invalid' && caught instanceof Error) {
        setProblems((p) => ({ ...p, primary: caught.message }))
      } else setError(caught)
      // Someone saved first: the next save goes on top of theirs, with what this person typed.
      if (reason === 'stale') void queryClient.invalidateQueries({ queryKey: brandingKey() })
    } finally {
      setPending(false)
    }
  }

  return {
    values,
    problems,
    error,
    pending,
    uploads,
    dirty: saved === null || !sameValues(values, saved) || uploads.items.length > 0,
    waitingForLogo: uploads.pendingCount > 0,
    set,
    blur,
    removeLogo: () => setValues((v) => ({ ...v, logoFileId: null })),
    save,
  }
}

export type BrandingForm = ReturnType<typeof useBrandingForm>
