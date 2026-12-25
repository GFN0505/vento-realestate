import { useMatches } from '@tanstack/react-router'
import type { AskPage, AskPageKey } from '@vento/shared'
import { useMemo } from 'react'

// What the person is looking at, sent with each question as a pointer only: the server re-reads
// the record and the company or project inside the person's limits (spec "Context lines").

/** The leaf route → page key. Anything else is `other`. */
const PAGES: Record<string, AskPageKey> = {
  '/_app/_shell/': 'home',
  '/_app/_shell/finance/': 'finance',
  '/_app/_shell/finance/buyers-who-owe': 'buyers_who_owe',
  '/_app/_shell/finance/receipts/{-$receiptId}': 'receipts',
  '/_app/_shell/sales': 'sales',
  '/_app/_shell/sales/units': 'units',
  '/_app/_shell/sales/units_/$unitId': 'unit',
  '/_app/_shell/sales/subscriptions/{-$subscriptionId}': 'subscriptions',
  '/_app/_shell/sales/overdue': 'overdue',
  '/_app/_shell/sales/applications/{-$applicationId}': 'applications',
  '/_app/_shell/projects/': 'projects',
  '/_app/_shell/projects/$projectId': 'project',
  '/_app/_shell/land/': 'land',
  '/_app/_shell/land/$parcelId': 'parcel',
  '/_app/_shell/approvals': 'approvals',
}

/** The record a page is about, by the param that names it. */
const RECORD_PARAM: Partial<Record<AskPageKey, string>> = {
  unit: 'unitId',
  project: 'projectId',
  parcel: 'parcelId',
}

// The contract takes UUID v7 ids only; anything else (a typo in the address) is left out rather
// than refusing the question.
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const idOrUndefined = (value: unknown) =>
  typeof value === 'string' && UUID_V7.test(value) ? value : undefined

type Leaf = { routeId: string; params: Record<string, string | undefined> }

/** Pure, for tests: the pointer for a leaf route and the shell's company and project. */
export function askPageOf(leaf: Leaf | undefined, shell: { entity?: string; project?: string }) {
  let key: AskPageKey = (leaf && PAGES[leaf.routeId]) || 'other'
  let recordId: string | undefined
  if (key === 'subscriptions' && leaf?.params.subscriptionId) {
    key = 'subscription'
    recordId = idOrUndefined(leaf.params.subscriptionId)
  }
  const param = RECORD_PARAM[key]
  if (param) recordId = idOrUndefined(leaf?.params[param])
  const page: AskPage = { key }
  if (recordId) page.recordId = recordId
  const entityId = idOrUndefined(shell.entity)
  if (entityId) page.entityId = entityId
  const projectId = idOrUndefined(shell.project)
  if (projectId) page.projectId = projectId
  return page
}

/** The live pointer for the page under the panel (a string while selecting, so it's stable). */
export function useAskPage(): AskPage {
  const text = useMatches({
    select: (matches) => {
      const last = matches.at(-1)
      const leaf = last && {
        routeId: last.routeId as string,
        params: last.params as Leaf['params'],
      }
      const search = (last?.search ?? {}) as { entity?: string; project?: string }
      return JSON.stringify(askPageOf(leaf, search))
    },
  })
  return useMemo(() => JSON.parse(text) as AskPage, [text])
}
