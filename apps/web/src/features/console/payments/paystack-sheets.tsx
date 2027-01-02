import { useQuery } from '@tanstack/react-query'
import { PAYSTACK_PAUSED_WORDS } from '@vento/shared'
import type { PaystackStopRow } from '@vento/shared/console'
import { SearchField } from '@vento/ui/components/search-field'
import { useEffect, useRef, useState } from 'react'
import { consoleClient } from '../api'
import { ChangeSheet } from '../changes/change-sheet'
import { ChoiceList, fieldLegend } from '../changes/choice-list'
import { useChange } from '../changes/use-change'
import { organizationMatchesQuery, paystackCompaniesQuery } from './queries'
import { useWords, WordsField } from './words-field'

const paystack = consoleClient.console.paystack

const CARD_HELP =
  "Shown on every company's Paystack card while it's off. Say what buyers should do, not why."
const OWNER_HELP =
  "Emailed to the company's owners and shown on its Paystack card. Say what happens for buyers, not why."
const BACK_ON = 'Card payments through Paystack are back on.'

/** All Paystack, everyone: off needs the words companies see; on previews as it opens. */
export function SwitchSheet({ turnOn, onClose }: { turnOn: boolean; onClose: () => void }) {
  const change = useChange(paystack.setSwitch, onClose)
  const words = useWords(PAYSTACK_PAUSED_WORDS.everyoneDefault)
  if (turnOn) {
    return (
      <ChangeSheet
        open
        onClose={onClose}
        change={change}
        title="Turn Paystack back on for everyone?"
        confirmLabel="Turn on for everyone"
        autoPreview={() => void change.preview({ scope: 'all', isOn: true })}
      />
    )
  }
  return (
    <ChangeSheet
      open
      onClose={onClose}
      change={change}
      title="Turn off Paystack for everyone"
      reviewTitle="Turn off Paystack for everyone?"
      description="New card payments and new buyer accounts through Paystack are paused for every company at once."
      confirmLabel="Turn off for everyone"
      destructive
      fieldsDirty={words.dirty}
      onReview={() => {
        const message = words.take()
        if (message) void change.preview({ scope: 'all', isOn: false, customerMessage: message })
      }}
      fields={<WordsField words={words} label="What companies see" help={CARD_HELP} />}
    />
  )
}

type Org = { id: string; name: string }
type Picked = { id: string; name: string }

const SEARCH_ID = 'paystack-org-search'

/** Finds the organization by name or owner email, then its company (archived ones last). */
function CompanyPicker({
  org,
  onOrg,
  entityId,
  onEntity,
}: {
  org: Org | null
  onOrg: (org: Org | null) => void
  entityId: string | undefined
  onEntity: (company: Picked) => void
}) {
  const [search, setSearch] = useState<string | undefined>(undefined)
  const matches = useQuery({ ...organizationMatchesQuery(search ?? ''), enabled: !!search && !org })
  const companies = useQuery({ ...paystackCompaniesQuery(org?.id ?? ''), enabled: !!org })
  const companyList = useRef<HTMLDivElement>(null)
  const searchBox = useRef<HTMLDivElement>(null)
  const picked = useRef(false)
  // Focus follows each step (U7, U8): the companies once an organization is picked, the search
  // box again after Change (not when the sheet first opens: the sheet places it then).
  useEffect(() => {
    if (org && companies.data) {
      picked.current = true
      companyList.current?.querySelector<HTMLElement>('[role="radio"]:not([disabled])')?.focus()
    }
  }, [org, companies.data])
  useEffect(() => {
    if (!org && picked.current) searchBox.current?.querySelector('input')?.focus()
  }, [org])
  if (!org) {
    return (
      <div ref={searchBox} className="flex flex-col gap-2">
        {/* A visible label (U10); the box's own name is the same word. */}
        <label htmlFor={SEARCH_ID} className={fieldLegend}>
          Organization
        </label>
        <SearchField
          id={SEARCH_ID}
          value={search}
          onSearch={setSearch}
          label="Organization"
          placeholder="Organization name or owner email"
          maxLength={100}
        />
        {search && matches.data && matches.data.items.length === 0 && (
          <p className="break-words text-muted-foreground text-xs">
            No organization matches “{search}”.
          </p>
        )}
        {matches.data && matches.data.items.length > 0 && (
          <ChoiceList
            legend="Pick the organization"
            value={undefined}
            onChange={(id) => {
              const found = matches.data?.items.find((o) => o.id === id)
              if (found) onOrg({ id: found.id, name: found.name })
            }}
            choices={matches.data.items.map((o) => ({
              value: o.id,
              label: <span className="break-words">{o.name}</span>,
              note: o.owner ? <span className="break-all">{o.owner.email}</span> : 'No owner',
            }))}
          />
        )}
      </div>
    )
  }
  const options = companies.data ?? []
  const allPaused = options.length > 0 && options.every((c) => c.stopId)
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 break-words text-[13px]">
          <span className={fieldLegend}>Organization</span>
          <br />
          <span className="font-semibold">{org.name}</span>
        </p>
        <button
          type="button"
          onClick={() => onOrg(null)}
          className="min-h-11 shrink-0 rounded-md px-2 font-medium text-[13px] text-link underline-offset-4 hover:underline md:min-h-8"
        >
          Change
        </button>
      </div>
      {companies.isPending ? (
        <p className="text-muted-foreground text-xs">Loading its companies…</p>
      ) : options.length === 0 ? (
        <p className="text-muted-foreground text-xs">{org.name} has no companies yet.</p>
      ) : (
        <div ref={companyList} className="flex flex-col gap-2">
          <ChoiceList
            legend="Company"
            value={entityId}
            onChange={(id) => {
              const found = options.find((c) => c.id === id)
              if (found) onEntity({ id: found.id, name: found.name })
            }}
            choices={options.map((c) => ({
              value: c.id,
              label: <span className="break-words">{c.name}</span>,
              disabled: c.stopId !== null,
              note: c.stopId
                ? 'Already paused'
                : [
                    c.connected ? 'Connected to Paystack' : 'Not connected',
                    c.archived && 'Archived',
                  ]
                    .filter(Boolean)
                    .join(' · '),
            }))}
          />
          {allPaused && (
            <p className="text-muted-foreground text-xs">All its companies are already paused.</p>
          )}
        </div>
      )}
    </div>
  )
}

/** Pause one company: find it, say what its owners are told, then the reason on review. */
export function StopSheet({ onClose }: { onClose: () => void }) {
  const change = useChange(paystack.stopCompany, onClose)
  const words = useWords(PAYSTACK_PAUSED_WORDS.everyoneDefault)
  const [org, setOrg] = useState<Org | null>(null)
  const [company, setCompany] = useState<Picked | null>(null)
  const [pickError, setPickError] = useState<string | null>(null)
  return (
    <ChangeSheet
      open
      onClose={onClose}
      change={change}
      title="Pause Paystack for a company"
      reviewTitle={company ? `Pause Paystack for ${company.name}?` : 'Pause Paystack?'}
      description="It holds whatever Paystack the company uses, now or later, until you turn it back on."
      confirmLabel="Pause Paystack"
      destructive
      fieldsDirty={words.dirty || org !== null}
      onReview={() => {
        if (!org || !company) {
          setPickError(org ? 'Pick the company.' : 'Find and pick the organization.')
          return
        }
        setPickError(null)
        const message = words.take()
        if (message) {
          void change.preview({
            organizationId: org.id,
            entityId: company.id,
            customerMessage: message,
          })
        }
      }}
      fields={
        <>
          <CompanyPicker
            org={org}
            onOrg={(next) => {
              setOrg(next)
              setCompany(null)
              // Picking the organization answers "Find and pick the organization." (U7).
              if (next) setPickError(null)
            }}
            entityId={company?.id}
            onEntity={(next) => {
              setCompany(next)
              setPickError(null)
            }}
          />
          {pickError && (
            <p role="alert" className="text-destructive text-xs">
              {pickError}
            </p>
          )}
          <WordsField words={words} label="What the company sees" help={OWNER_HELP} />
        </>
      }
    />
  )
}

/** Start a stopped company again, with what its owners are told. */
export function StartSheet({ stop, onClose }: { stop: PaystackStopRow; onClose: () => void }) {
  const change = useChange(paystack.startCompany, onClose)
  const words = useWords(BACK_ON)
  return (
    <ChangeSheet
      open
      onClose={onClose}
      change={change}
      title={`Turn Paystack back on for ${stop.company.name}`}
      reviewTitle={`Turn Paystack back on for ${stop.company.name}?`}
      description={stop.organization.name}
      confirmLabel="Turn Paystack back on"
      fieldsDirty={words.dirty}
      onReview={() => {
        const message = words.take()
        if (message) {
          void change.preview({
            organizationId: stop.organization.id,
            entityId: stop.company.id,
            customerMessage: message,
          })
        }
      }}
      fields={<WordsField words={words} label="What the company sees" help={OWNER_HELP} />}
    />
  )
}
