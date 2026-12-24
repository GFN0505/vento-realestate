import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { PriceListDetail, PriceOverview, RoundTo } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { useOnline } from '@vento/ui/lib/connection'
import { todayInLagos } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { LoaderCircleIcon, TagIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { SendForApprovalSheet } from '@/features/approvals/send/send-for-approval-sheet'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { SheetFrame } from '@/features/team/sheet-frame'
import { client } from '@/lib/orpc'
import { can } from '@/lib/permissions'
import { gridQuery, priceListQuery, priceOverviewQuery } from '../units/units-queries'
import { PriceListForm, type TypeRow } from './price-list-form'
import type { PriceListSheetProps } from './price-list-lazy'
import {
  baseColumn,
  blankList,
  fromDetail,
  isPercent,
  type ListFields,
  nextPhase,
} from './price-list-values'
import { DecisionNote, PriceListView } from './price-list-view'
import { PRICE_LISTS_COPY } from './price-words'
import { usePriceListSave } from './use-price-list-save'

/** The price-list sheet's title: what it's for. */
function titleOf(p: PriceListSheetProps, list: PriceListDetail | undefined) {
  if (list) return list.name
  return p.kind === 'next' ? PRICE_LISTS_COPY.nextPhase : PRICE_LISTS_COPY.newList
}

/**
 * A price list (board PriceList, schedule dialog; `?list=`, `?sheet=new|next`): a draft is edited
 * here and sent for approval; an approved or waiting list opens read-only.
 */
export function PriceListSheet(props: PriceListSheetProps) {
  const guard: Guard = useRef(null)
  const open = Boolean(props.listId || props.kind)
  const canEdit = can(useEffectiveAccess().permissions, 'sales', 'edit')
  const detail = useQuery({ ...priceListQuery(props.listId ?? ''), enabled: Boolean(props.listId) })
  const overview = useQuery({ ...priceOverviewQuery(props.projectId), enabled: open }).data
  const list = props.listId ? detail.data : undefined
  const editable = !list || (list.status === 'draft' && !list.waiting && list.can.edit && canEdit)
  const ready = overview && (!props.listId || list)
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => !next && (!guard.current || guard.current()) && props.onClose()}
    >
      <SheetFrame
        title={titleOf(props, list)}
        description={props.projectName}
        lead={<TagIcon aria-hidden className="size-5 text-muted-foreground" />}
        className="sm:w-[min(100vw,640px)]"
      >
        {!ready ? (
          <Skeleton aria-hidden className="h-64 w-full rounded-[10px]" />
        ) : !editable && list ? (
          <PriceListView
            list={list}
            onNextPhase={canEdit && list.status === 'approved' ? props.onNextPhase : null}
          />
        ) : (
          <Editor {...props} list={list ?? null} overview={overview} guard={guard} />
        )}
      </SheetFrame>
    </Sheet>
  )
}

type EditorProps = PriceListSheetProps & {
  list: PriceListDetail | null
  overview: PriceOverview
  guard: Guard
}

function Editor({ list, overview, guard, ...p }: EditorProps) {
  const id = useId()
  const online = useOnline()
  const today = todayInLagos()
  const queryClient = useQueryClient()
  const units = useQuery(gridQuery(p.projectId)).data?.items ?? []
  const [percent, setPercent] = useState('')
  const [roundTo, setRoundTo] = useState<RoundTo | ''>('1000000.00')
  const [initial, setInitial] = useState<ListFields>(() =>
    list ? fromDetail(list) : p.kind === 'next' ? nextPhase(overview, '', null) : blankList(),
  )
  const [fields, setFields] = useState(initial)
  // The version this sheet read: a refetch never moves it, so Save can't overwrite a colleague's
  // change unseen (the Edit unit sheet's way); Check the latest moves it on purpose.
  const [base, setBase] = useState(list)
  const [refreshed, setRefreshed] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const dirty = JSON.stringify(fields) !== JSON.stringify(initial)
  const discard = useDiscard(dirty, guard, p.onClose, list ? 'list' : 'sheet')
  const save = usePriceListSave({
    projectId: p.projectId,
    formId: id,
    list: base,
    fields,
    dirty,
    onSaved: (saved) => {
      discard.saved()
      setInitial(fields)
      setBase(saved)
    },
    onCreated: p.onCreated,
    onDone: () => {
      discard.saved()
      p.onClose()
    },
  })
  const set = (patch: Partial<ListFields>) => setFields((f) => ({ ...f, ...patch }))
  const reprice = (nextPercent: string, nextRound: RoundTo | '') => {
    const raised = nextPhase(overview, isPercent(nextPercent) ? nextPercent : '', nextRound || null)
    set({ prices: raised.prices, unitPrices: raised.unitPrices })
  }
  /** Loads the latest draft under this person's own changes. */
  async function checkLatest() {
    if (!base) return
    try {
      const latest = await client.sales.priceLists.get({ id: base.id })
      queryClient.setQueryData(priceListQuery(latest.id).queryKey, latest)
      const next = fromDetail(latest)
      const keys = Object.keys(next) as (keyof ListFields)[]
      const mine = (k: keyof ListFields) => JSON.stringify(fields[k]) !== JSON.stringify(initial[k])
      setFields(
        Object.fromEntries(keys.map((k) => [k, mine(k) ? fields[k] : next[k]])) as ListFields,
      )
      setInitial(next)
      setBase(latest)
      setRefreshed(true)
      save.caughtUp()
    } catch {
      // The error stays as it was; Try again is the same button.
    }
  }
  const current = baseColumn(overview)
  const types: TypeRow[] = overview.rows.map((r) => ({
    id: r.type.id,
    name: r.type.name,
    unitCount: r.unitCount,
    current: overview.columns[current]?.phase === 'current' ? (r.prices[current] ?? null) : null,
  }))

  return (
    <>
      <form
        id={id}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void save.start()
        }}
        className="flex flex-1 flex-col gap-5"
      >
        {list && <DecisionNote list={list} />}
        <PriceListForm
          formId={id}
          fields={fields}
          set={set}
          problems={save.problems}
          types={types}
          units={units}
          today={today}
          raise={
            p.kind === 'next' && !list
              ? {
                  percent,
                  roundTo,
                  onPercent: (v) => {
                    setPercent(v)
                    reprice(v, roundTo)
                  },
                  onRoundTo: (v) => {
                    setRoundTo(v)
                    reprice(percent, v)
                  },
                }
              : undefined
          }
        />
        <SheetFooter>
          <SaveErrorAlert error={save.error} />
          {save.stale && (
            <Button
              type="button"
              variant="outline"
              onClick={() => void checkLatest()}
              className="self-start max-md:h-11"
            >
              Check the latest
            </Button>
          )}
          {refreshed && !save.stale && (
            <p role="status" className="text-muted-foreground text-sm">
              Showing the latest. Your changes are still here.
            </p>
          )}
          {!online && <p className="text-muted-foreground text-sm">{OFFLINE_SAVE_ERROR}</p>}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {list?.can.delete && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => setDeleting(true)}
                className="mr-auto text-destructive max-md:h-11"
              >
                Delete draft
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={save.pending || !online || save.stale}
              onClick={() => void save.saveDraft()}
              className="max-md:h-11"
            >
              Save draft
            </Button>
            <Button
              type="submit"
              disabled={save.pending || !online || save.stale}
              aria-busy={save.pending || undefined}
              className="max-md:h-11 max-md:flex-1"
            >
              {save.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              Send for approval
            </Button>
          </div>
        </SheetFooter>
      </form>
      <SendForApprovalSheet
        open={save.asking !== null}
        onOpenChange={(o) => !o && save.stopAsking()}
        summary={
          <span className="font-semibold">
            {save.asking?.list.name ?? fields.name} · {p.projectName}
          </span>
        }
        chain={save.asking?.chain || null}
        pending={save.pending}
        error={save.sendError}
        onSend={(reason) => void save.send(reason)}
      />
      {list && (
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          title={`Delete ${list.name}?`}
          confirmLabel="Delete draft"
          destructive
          pending={save.pending}
          onConfirm={() => void save.remove(list).then(() => setDeleting(false))}
        >
          The draft and its prices go. Approved lists aren't affected.
        </ConfirmDialog>
      )}
      {discard.dialog}
    </>
  )
}
