import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { NativeSelect } from '@vento/ui/components/native-select'
import { PageHeader } from '@vento/ui/components/page-header'
import { uuidParam } from '@vento/ui/lib/search-params'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useCallback, useId, useRef, useState } from 'react'
import { rememberedEntity } from '@/features/entity/current-entity'
import { entitiesQuery } from '@/features/entity/use-current-entity'
import { useMe } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { applicationFormQuery } from '../applications/applications-queries'
import { ApplicationFormForm } from './application-form-form'
import { FORM_COPY } from './application-form-words'

const route = getRouteApi('/_app/_shell/settings/application-form')

/**
 * Settings → Application form (pattern: settings page; SCREENS row 158): one company's optional
 * questions, intro and declaration, with `?company=` picking which. Opens on the company named,
 * else the one last picked in the top bar, else the first.
 */
export function ApplicationFormPage() {
  usePageTitle(FORM_COPY.title, { module: 'sales' })
  const me = useMe()
  const pickerId = useId()
  const picker = useRef<HTMLSelectElement>(null)
  const named = uuidParam(route.useSearch().company)
  const navigate = route.useNavigate()
  const companies = useQuery(entitiesQuery())
  const options = companies.data?.items ?? []
  const listed = (id: string | null | undefined) =>
    id && options.some((c) => c.id === id) ? id : null
  const remembered = me.organization ? rememberedEntity(me.organization.id) : null
  const entityId = listed(named) ?? listed(remembered) ?? options[0]?.id ?? null
  const query = useQuery({ ...applicationFormQuery(entityId ?? ''), enabled: entityId !== null })
  const form = query.data
  // Switching company with unsaved changes asks first: the address changes, not the page.
  const [dirty, setDirty] = useState(false)
  const onDirty = useCallback((d: boolean) => setDirty(d), [])
  const [asking, setAsking] = useState<string | null>(null)
  const pick = (company: string) => void navigate({ search: { company }, replace: true })

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={FORM_COPY.title} description={FORM_COPY.description} />
      {options.length > 1 && entityId && (
        <div className="flex max-w-sm flex-col gap-1.5">
          <label htmlFor={pickerId} className="font-semibold text-muted-foreground text-xs">
            {FORM_COPY.company}
          </label>
          <NativeSelect
            ref={picker}
            id={pickerId}
            name="company"
            value={entityId}
            onChange={(e) => (dirty ? setAsking(e.target.value) : pick(e.target.value))}
          >
            {options.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        </div>
      )}
      {(companies.isError && !companies.data) || (query.isError && !form) ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-[13px] text-muted-foreground">
            {FORM_COPY.loadFailed}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void (companies.isError ? companies.refetch() : query.refetch())}
            className="max-md:h-11"
          >
            Try again
          </Button>
        </div>
      ) : companies.isSuccess && !entityId ? (
        <p className="text-[13px] text-muted-foreground">{FORM_COPY.noCompany}</p>
      ) : !form ? (
        <FormSkeleton />
      ) : (
        <ApplicationFormForm key={form.entityId} form={form} onDirty={onDirty} />
      )}
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => !open && setAsking(null)}
        title={FORM_COPY.discardTitle}
        confirmLabel={FORM_COPY.discardConfirm}
        cancelLabel="Keep editing"
        destructive
        returnFocus={picker}
        onConfirm={() => {
          if (asking) pick(asking)
          setAsking(null)
        }}
      >
        {FORM_COPY.discardBody}
      </ConfirmDialog>
    </div>
  )
}

function FormSkeleton() {
  return (
    <div aria-hidden className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
      <div className="flex flex-col gap-4">
        <Skeleton className="h-80 rounded-[10px]" />
        <Skeleton className="h-44 rounded-[10px]" />
        <Skeleton className="h-64 rounded-[10px]" />
      </div>
      <Skeleton className="h-[46rem] rounded-[10px] max-2xl:hidden" />
    </div>
  )
}
