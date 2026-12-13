import { useQuery } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { PaletteIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useMe } from '@/features/preview/use-effective-permissions'
import { brandingQuery } from './branding-queries'
import { BRANDING_COPY } from './branding-words'

type Props = {
  companyId: string
  /** Closes the sheet, then calls `next`; with unsaved changes it asks first (and `next` waits). */
  onLeave: (next: () => void) => void
}

/**
 * The company sheet's **Branding** section (Sales spec, Company branding): "Same as Vento Homes
 * Ltd", or its own. The fields live on Settings → Branding for that company, where the preview
 * has room; the sheet closes on the way there.
 */
export function CompanyBrandingSection({ companyId, onLeave }: Props) {
  const router = useRouter()
  const organization = useMe().organization?.name ?? 'your organization'
  const query = useQuery(brandingQuery(companyId))
  const company = query.data?.company
  const own = company?.mode === 'own'
  const editable = query.data?.can.editCompany === true
  const go = () =>
    onLeave(
      () => void router.navigate({ to: '/settings/branding', search: { company: companyId } }),
    )
  if (query.isError) return null
  return (
    <section aria-labelledby="company-branding" className="flex flex-col gap-2 border-t pt-5">
      <h3 id="company-branding" className="font-semibold text-muted-foreground text-xs">
        {BRANDING_COPY.title}
      </h3>
      {!company ? (
        <Skeleton aria-hidden className="h-11 w-full" />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-[13px]">
            <PaletteIcon aria-hidden className="size-4 text-muted-foreground" />
            {own ? BRANDING_COPY.ownBranding : BRANDING_COPY.sameAs(organization)}
          </p>
          {editable && (
            <Button type="button" variant="outline" size="sm" onClick={go} className="max-md:h-11">
              {own ? BRANDING_COPY.editOwn : BRANDING_COPY.useOwn}
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
