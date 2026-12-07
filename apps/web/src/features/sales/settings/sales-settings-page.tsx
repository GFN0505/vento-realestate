import { useQuery, useQueryClient } from '@tanstack/react-query'
import { discountLimitPercent, type SalesSettings } from '@vento/shared'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { usePageTitle } from '@/features/shell/use-page-title'
import { OFFLINE_SAVE_ERROR } from '@/lib/api-errors'
import { connection, useOnline } from '@/lib/connection'
import { errorReason } from '@/lib/error-data'
import { client } from '@/lib/orpc'
import { describedBy, LabeledField } from '../form-parts'
import { SALES_TOAST } from '../sales-toast'
import { salesSettingsQuery } from '../units/units-queries'

/** "5.00" → "5", "7.50" → "7.5". */
const shown = (percent: string) => percent.replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')

/**
 * Settings → Sales (pattern: settings page; replaces "Fee and sales defaults"). Slice 1 holds the
 * discount limit, stored now and used when subscriptions arrive. Owners and admins with every
 * company change it; everyone else reads it.
 */
export function SalesSettingsPage() {
  usePageTitle('Sales settings', { module: 'sales' })
  const query = useQuery(salesSettingsQuery())
  const data = query.data
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Sales" description="How your team sells units." />
      {query.isError && !data ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-[13px] text-muted-foreground">
            Sales settings couldn't load. Check your connection and try again.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
            className="max-md:h-11"
          >
            Try again
          </Button>
        </div>
      ) : !data ? (
        <Skeleton aria-hidden className="h-40 w-full rounded-[10px]" />
      ) : (
        <DiscountLimit settings={data} />
      )}
    </div>
  )
}

function DiscountLimit({ settings }: { settings: SalesSettings }) {
  const id = useId()
  const queryClient = useQueryClient()
  const online = useOnline()
  // Kept mounted across saves and refetches: what the person typed never resets under them.
  const [value, setValue] = useState(shown(settings.discountLimitPercent))
  const [problem, setProblem] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  // Someone saved first: their value is shown, with this person's own beside it.
  const [stale, setStale] = useState<{ message: string; typed: string } | null>(null)
  const [pending, setPending] = useState(false)
  const dirty = value.trim() !== shown(settings.discountLimitPercent)

  async function save() {
    setError(null)
    setStale(null)
    const parsed = discountLimitPercent.safeParse(value)
    if (!parsed.success) return setProblem(parsed.error.issues[0]?.message ?? 'Enter a percentage')
    setProblem(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      const saved = await client.sales.settings.update({
        expectedVersion: settings.version,
        discountLimitPercent: value.trim(),
      })
      queryClient.setQueryData(salesSettingsQuery().queryKey, saved)
      setValue(shown(saved.discountLimitPercent))
      toast.success(`Discount limit set to ${shown(saved.discountLimitPercent)}%`, SALES_TOAST)
    } catch (caught) {
      if (errorReason(caught) === 'stale' && caught instanceof Error) {
        const typed = value.trim()
        const latest = await queryClient.fetchQuery({ ...salesSettingsQuery(), staleTime: 0 })
        setValue(shown(latest.discountLimitPercent))
        setStale({ message: caught.message, typed })
      } else setError(caught)
    } finally {
      setPending(false)
    }
  }

  const readOnly = !settings.can.edit
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      className="flex flex-col gap-4 rounded-[10px] border bg-card p-4 sm:p-6"
    >
      <LabeledField
        id={`${id}-limit`}
        label="Discount limit"
        hint={
          readOnly
            ? 'Discounts up to this need no approval.'
            : 'Discounts up to this need no approval. Used when subscriptions arrive.'
        }
        error={problem}
        className="max-w-sm"
      >
        <div className="relative">
          <Input
            id={`${id}-limit`}
            name="discountLimit"
            inputMode="decimal"
            autoComplete="off"
            value={value}
            disabled={readOnly}
            onChange={(e) => setValue(e.target.value)}
            className="pr-8 tabular-nums"
            {...describedBy(`${id}-limit`, problem, true)}
          />
          <span
            aria-hidden
            className="-translate-y-1/2 pointer-events-none absolute top-1/2 right-3 text-muted-foreground text-sm"
          >
            %
          </span>
        </div>
      </LabeledField>
      {stale && (
        <div role="alert" className="flex max-w-sm flex-col items-start gap-2 text-[13px]">
          <p>
            {stale.message} The limit is now {shown(settings.discountLimitPercent)}%; you typed{' '}
            {stale.typed}%.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setValue(stale.typed)
              setStale(null)
            }}
            className="max-md:h-11"
          >
            Use {stale.typed}%
          </Button>
        </div>
      )}
      {readOnly && (
        <p className="text-[13px] text-muted-foreground">
          Only owners and admins with every company can change this.
        </p>
      )}
      <SaveErrorAlert error={error} />
      {!readOnly && (
        <Button
          type="submit"
          disabled={pending || !online || !dirty}
          aria-busy={pending || undefined}
          className="self-start max-md:h-11"
        >
          {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          Save
        </Button>
      )}
    </form>
  )
}
