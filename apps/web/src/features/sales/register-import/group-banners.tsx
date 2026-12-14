import {
  dueDateText,
  type RegisterCountsOutput,
  UNIT_KIND_LABELS,
  UNIT_KINDS,
  type UnitKind,
} from '@vento/shared'
import { useId, useState } from 'react'
import { NativeSelect } from '@/components/native-select'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { todayInLagos } from '@/lib/format'
import type { Area } from './register-fixes'
import { lastMonthEnd, rowsText } from './register-words'
import type { GroupFix, RegisterFixes } from './use-register-fixes'

type Group = RegisterCountsOutput['groups'][number]
type Type = { id: string; name: string }

type Props = {
  groups: readonly Group[]
  projectName: string
  areas: readonly Area[]
  types: readonly Type[]
  fixes: RegisterFixes
}

const BOX =
  'flex flex-col gap-2 rounded-[10px] border border-status-amber-border bg-status-amber-bg px-4 py-3 text-sm'
const CONTROL = 'h-9 max-md:h-11 md:h-9'

/**
 * One banner per group of rows a single answer fixes (plan §6): a type the project doesn't have
 * (**Create type** with its kind, or use one of the project's), a block it doesn't have (pick one
 * or leave it blank), and rows with no paid-as-at date (**Use 30 Nov 2026**).
 */
export function GroupBanners({ groups, ...rest }: Props) {
  if (groups.length === 0) return null
  return (
    <ul aria-label="Fix many rows at once" className="flex flex-col gap-2">
      {groups.map((g) => (
        <li key={`${g.kind}:${g.key}`} className={BOX}>
          <GroupBanner group={g} {...rest} />
        </li>
      ))}
    </ul>
  )
}

function GroupBanner({
  group: g,
  projectName,
  areas,
  types,
  fixes,
}: { group: Group } & Omit<Props, 'groups'>) {
  const id = useId()
  const [kind, setKind] = useState<UnitKind>('house')
  const [typeId, setTypeId] = useState('')
  const [areaId, setAreaId] = useState('')
  const [date, setDate] = useState(() => lastMonthEnd(todayInLagos()))
  const busy = fixes.pending.has(`group:${g.kind}:${g.key}`)
  const lock = { 'aria-disabled': busy || undefined, 'aria-busy': busy || undefined }
  const send = (fix: GroupFix) => !busy && void fixes.fixGroup(fix)
  const count = <span className="text-muted-foreground"> · {rowsText(g.rows)}</span>

  if (g.kind === 'type') {
    return (
      <>
        <p>
          <span className="font-medium">{g.label}</span> isn’t a type in {projectName}
          {count}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect
            id={`${id}-kind`}
            aria-label={`Kind for ${g.label}`}
            value={kind}
            onChange={(e) => setKind(e.target.value as UnitKind)}
            className={CONTROL}
          >
            {UNIT_KINDS.map((k) => (
              <option key={k} value={k}>
                {UNIT_KIND_LABELS[k]}
              </option>
            ))}
          </NativeSelect>
          <Button
            size="sm"
            {...lock}
            aria-label={`Create type ${g.label}`}
            className="max-md:h-11"
            onClick={() => send({ kind: 'type', key: g.key, fix: { createKind: kind } })}
          >
            Create type
          </Button>
          {types.length > 0 && (
            <>
              <span className="text-muted-foreground">or</span>
              <NativeSelect
                aria-label={`Existing type for ${g.label}`}
                value={typeId}
                onChange={(e) => setTypeId(e.target.value)}
                className={CONTROL}
              >
                <option value="">Use one of the project’s types</option>
                {types.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </NativeSelect>
              <Button
                size="sm"
                variant="outline"
                {...lock}
                disabled={!typeId}
                aria-label={`Use type for ${g.label}`}
                className="max-md:h-11"
                onClick={() => send({ kind: 'type', key: g.key, fix: { unitTypeId: typeId } })}
              >
                Use type
              </Button>
            </>
          )}
        </div>
      </>
    )
  }
  if (g.kind === 'block') {
    return (
      <>
        <p>
          No block called <span className="font-medium">{g.label}</span> in {projectName}
          {count}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect
            aria-label={`Block for ${g.label}`}
            value={areaId}
            onChange={(e) => setAreaId(e.target.value)}
            className={CONTROL}
          >
            <option value="">Leave blank</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </NativeSelect>
          <Button
            size="sm"
            {...lock}
            aria-label={`Use for these rows: ${g.label}`}
            className="max-md:h-11"
            onClick={() => send({ kind: 'block', key: g.key, fix: { areaId: areaId || null } })}
          >
            Use for these rows
          </Button>
        </div>
      </>
    )
  }
  return (
    <>
      <p>
        {g.rows === 1 ? '1 row has' : `${g.rows.toLocaleString('en-NG')} rows have`} paid to date
        but no paid-as-at date
      </p>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (date) send({ kind: 'asAt', key: 'missing', fix: { date } })
        }}
      >
        <Input
          type="date"
          aria-label="Paid as at"
          value={date}
          max={todayInLagos()}
          onChange={(e) => setDate(e.target.value)}
          className="h-9 w-44 max-md:h-11"
        />
        <Button type="submit" size="sm" {...lock} disabled={!date} className="max-md:h-11">
          {date ? `Use ${dueDateText(date)}` : 'Use date'}
        </Button>
      </form>
    </>
  )
}
