import { useQueryClient } from '@tanstack/react-query'
import type { BrandingView } from '@vento/shared'
import { PaletteIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { ReadOnlyNote } from '@/features/settings/read-only-note'
import { apiErrorMessage } from '@/lib/api-errors'
import { client } from '@/lib/orpc'
import { brandingKey } from './branding-queries'
import { BRANDING_COPY } from './branding-words'

type Props = { view: BrandingView; organization: string }

/**
 * A company still on the organization's branding (spec: "Same as Vento Homes Ltd"), with
 * **Use its own branding** for those who may change it.
 */
export function CompanySameCard({
  view,
  organization,
  onUseOwn,
}: Props & { onUseOwn: () => void }) {
  const company = view.company
  if (!company) return null
  return (
    <div className="flex flex-col items-start gap-4 rounded-[10px] border bg-card p-4 sm:p-6">
      <span
        aria-hidden
        className="tile-gradient flex size-11 items-center justify-center rounded-xl text-tile-icon"
      >
        <PaletteIcon className="size-5" strokeWidth={1.8} />
      </span>
      <div className="flex flex-col gap-1">
        <p className="font-semibold text-[15px]">
          {BRANDING_COPY.usingOrganization(company.name, organization)}
        </p>
        <p className="text-[13px] text-muted-foreground">
          {BRANDING_COPY.companyDescription(organization)}
        </p>
      </div>
      {view.can.editCompany ? (
        <Button onClick={onUseOwn} className="max-md:h-11 max-md:w-full">
          {BRANDING_COPY.useOwn}
        </Button>
      ) : (
        <ReadOnlyNote className="w-full">{BRANDING_COPY.readOnlyCompany}</ReadOnlyNote>
      )}
    </div>
  )
}

/** Above a company's own branding: who may change it, or the way back to the organization's. */
export function CompanyModeNotice({ view, organization }: Props) {
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState(false)
  const [pending, setPending] = useState(false)
  const company = view.company
  if (!company) return null
  if (!view.can.editCompany) return <ReadOnlyNote>{BRANDING_COPY.readOnlyCompany}</ReadOnlyNote>
  // Not saved yet: there's nothing of its own to go back from.
  if (company.mode === 'same') return null

  async function backToOrganization() {
    if (!company) return
    setPending(true)
    try {
      await client.branding.saveCompany({ entityId: company.entityId, mode: 'same' })
      setAsking(false)
      await queryClient.invalidateQueries({ queryKey: brandingKey() })
      toast.success(`${company.name} uses ${organization}'s branding`)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3.5 py-3 text-[13px]">
      <p>{BRANDING_COPY.ownBranding}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setAsking(true)}
        className="max-md:h-11"
      >
        {BRANDING_COPY.organizationBranding(organization)}
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={`Use ${organization}'s branding for ${company.name}?`}
        confirmLabel={BRANDING_COPY.organizationBranding(organization)}
        pending={pending}
        onConfirm={() => void backToOrganization()}
      >
        {`Its own logo, colours and contact details are removed. Letters already issued keep theirs.`}
      </ConfirmDialog>
    </div>
  )
}
