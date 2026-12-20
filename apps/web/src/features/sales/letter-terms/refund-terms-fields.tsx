import { REFUND_CLAUSE_MAX, type RefundTermsView, refundTerms } from '@vento/shared'
import { Input } from '@/components/ui/input'
import { describedBy, LabeledField } from '@/features/sales/form-parts'

/*
 * Refund terms (payments spec slice 5, Sales slice 7 plan §6): what the buyer's contract lets the
 * developer keep when a sale is cancelled or defaulted, and the clause it comes from. Kept with the
 * letter terms (Documents edit); the server checks them again. Contract data the lawyers set,
 * not a statutory rule.
 */

export type RefundDraft = {
  cancelPercent: string
  cancelClause: string
  defaultPercent: string
  defaultClause: string
}

export const REFUND_FIELDS = [
  'cancelPercent',
  'cancelClause',
  'defaultPercent',
  'defaultClause',
] as const satisfies readonly (keyof RefundDraft)[]

/** "15.00" → "15", "12.50" → "12.5": as a person would type it. */
const typed = (percent: string) =>
  percent.includes('.') ? percent.replace(/0+$/, '').replace(/\.$/, '') : percent

export function refundDraftOf(r: RefundTermsView): RefundDraft {
  return {
    cancelPercent: typed(r.onCancel.percent),
    cancelClause: r.onCancel.clause ?? '',
    defaultPercent: typed(r.onDefault.percent),
    defaultClause: r.onDefault.clause ?? '',
  }
}

export const sameRefund = (a: RefundDraft, b: RefundDraft) =>
  REFUND_FIELDS.every((k) => a[k].trim() === b[k].trim())

type Parsed =
  | { ok: true; value: ReturnType<typeof refundTerms.parse> }
  | { ok: false; problems: Partial<Record<keyof RefundDraft, string>> }

/** The shared schema's answer, with its words on the field each belongs to. */
export function parseRefund(d: RefundDraft): Parsed {
  const out = refundTerms.safeParse({
    onCancel: { percent: d.cancelPercent, clause: d.cancelClause },
    onDefault: { percent: d.defaultPercent, clause: d.defaultClause },
  })
  if (out.success) return { ok: true, value: out.data }
  const problems: Partial<Record<keyof RefundDraft, string>> = {}
  for (const issue of out.error.issues) {
    const [kind, field] = issue.path
    const key = `${kind === 'onCancel' ? 'cancel' : 'default'}${field === 'clause' ? 'Clause' : 'Percent'}`
    problems[key as keyof RefundDraft] ??= issue.message
  }
  return { ok: false, problems }
}

/** "Keep 15% · clause 9.2", "Keep 10%", or "Refund everything received". */
export function keepWords(t: RefundTermsView['onCancel']): string {
  const percent = typed(t.percent)
  if (percent === '0' && !t.clause) return 'Refund everything received'
  return `Keep ${percent}%${t.clause ? ` · clause ${t.clause}` : ''}`
}

type Props = {
  formId: string
  draft: RefundDraft
  problems: Partial<Record<keyof RefundDraft, string>>
  onChange: (patch: Partial<RefundDraft>) => void
}

/** Two rows: "On cancellation, keep [ ]% · Clause [ ]", "On default, keep [ ]% · Clause [ ]". */
export function RefundTermsFields({ formId, draft, problems, onChange }: Props) {
  const fid = (key: keyof RefundDraft) => `${formId}-${key}`
  const row = (kind: 'cancel' | 'default', label: string) => {
    const percent = `${kind}Percent` as const
    const clause = `${kind}Clause` as const
    return (
      // Wide enough for "On cancellation, keep" on one line, so both labels sit on one baseline.
      <div className="grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)] items-start gap-3">
        <LabeledField id={fid(percent)} label={label} error={problems[percent]}>
          <div className="relative">
            <Input
              id={fid(percent)}
              name={percent}
              inputMode="decimal"
              autoComplete="off"
              placeholder="e.g. 10"
              value={draft[percent]}
              onChange={(e) => onChange({ [percent]: e.target.value.replace(/[^\d.]/g, '') })}
              className="h-11 pr-7 tabular-nums"
              {...describedBy(fid(percent), problems[percent])}
            />
            <span
              aria-hidden
              className="-translate-y-1/2 pointer-events-none absolute top-1/2 right-3 text-muted-foreground text-sm"
            >
              %
            </span>
          </div>
        </LabeledField>
        <LabeledField id={fid(clause)} label="Clause (optional)" error={problems[clause]}>
          <Input
            id={fid(clause)}
            name={clause}
            autoComplete="off"
            maxLength={REFUND_CLAUSE_MAX}
            placeholder="e.g. 9.2"
            value={draft[clause]}
            onChange={(e) => onChange({ [clause]: e.target.value })}
            className="h-11"
            {...describedBy(fid(clause), problems[clause])}
          />
        </LabeledField>
      </div>
    )
  }
  return (
    <fieldset className="flex flex-col gap-3 rounded-[10px] border p-3.5">
      <legend className="px-1 font-medium text-sm">Refund terms</legend>
      <p className="text-[13px] text-muted-foreground">
        What the buyer’s contract lets you keep when a sale ends. Your lawyers set these.
      </p>
      {row('cancel', 'On cancellation, keep')}
      {row('default', 'On default, keep')}
    </fieldset>
  )
}
