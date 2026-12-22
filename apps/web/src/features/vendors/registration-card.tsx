import type { VendorDetail, VendorRegistration } from '@vento/shared'
import { ChevronDownIcon, PlusIcon } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { RegistrationRow } from './registration-row'

type Props = {
  vendor: VendorDetail
  /** Null for those who can't change vendors (or when archived). */
  onAdd: (() => void) | null
  /** The expiry banner leads with Add renewed certificate: Add registration steps back. */
  quietAdd?: boolean
  onRemove: ((registrationId: string) => void) | null
  onView: (registrationId: string) => void
  onDownload: (registrationId: string) => void
  busy: string | null
  onIntent: () => void
}

/** The current one per body, by the API's order; removed and renewed ones are history. */
export function splitRegistrations(list: readonly VendorRegistration[]) {
  const current = list.filter((r) => r.current && !r.removed)
  const past = list.filter((r) => !r.current || r.removed)
  return { current, past }
}

/**
 * Registration (board ContractorProfile, without CAC, TIN checks, insurance and bank, which
 * aren't in this slice): the current registration per body with its expiry and certificate;
 * renewed and removed ones under **History**. Rows are never edited: a wrong one is removed
 * with a reason.
 */
export function RegistrationCard(props: Props) {
  const { vendor, onAdd, onIntent, quietAdd = false } = props
  const { current, past } = splitRegistrations(vendor.registrations)
  const [history, setHistory] = useState(false)
  return (
    <section
      aria-labelledby="registration-title"
      className="flex flex-col rounded-[10px] border bg-card"
    >
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3 sm:px-5">
        <h2 id="registration-title" className="font-heading font-semibold text-[15px]">
          Registration
        </h2>
        {onAdd && (
          <Button
            variant={quietAdd ? 'ghost' : 'outline'}
            size="sm"
            onClick={onAdd}
            onPointerEnter={onIntent}
            onFocus={onIntent}
            className="max-md:h-11"
          >
            <PlusIcon aria-hidden />
            Add registration
          </Button>
        )}
      </div>
      <div className="flex flex-col px-4 py-2 sm:px-5">
        {current.length === 0 ? (
          <p className="py-3 text-[13px] text-muted-foreground">
            {onAdd
              ? 'No registration on record. Add a COREN, CORBON or ARCON registration with its certificate.'
              : 'No registration on record.'}
          </p>
        ) : (
          <ul aria-label="Current registrations" className="flex flex-col divide-y">
            {current.map((r) => (
              <RegistrationRow key={r.id} registration={r} {...props} />
            ))}
          </ul>
        )}
        {past.length > 0 && (
          <div className="flex flex-col border-t pt-1">
            <button
              type="button"
              aria-expanded={history}
              onClick={() => setHistory((h) => !h)}
              className="flex min-h-11 items-center gap-1.5 self-start rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-9"
            >
              <ChevronDownIcon
                aria-hidden
                className={`size-4 transition-transform duration-150 motion-reduce:transition-none ${history ? 'rotate-180' : ''}`}
              />
              History ({past.length})
            </button>
            {history && (
              <ul aria-label="Registration history" className="flex flex-col divide-y">
                {past.map((r) => (
                  <RegistrationRow key={r.id} registration={r} {...props} onRemove={null} past />
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
