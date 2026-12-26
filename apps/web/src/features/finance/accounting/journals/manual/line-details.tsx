import { Input } from '@vento/ui/ui/input'
import { LabeledField } from '@/features/sales/form-parts'
import type { LineAccount } from '../../lines/line-accounts'
import { LineFxFields, lineFieldId, lineFieldProps } from '../../lines/line-fields'
import { OtherCompanyField, ProjectField } from '../../lines/line-pickers'
import type { LineValues } from '../../lines/line-values'
import { type JournalLine, lineFormId } from './journal-values'
import { JOURNAL_COPY } from './journal-words'

type Props = {
  line: JournalLine
  account: LineAccount | undefined
  entityId: string
  entryOn: string
  problems: Record<string, string>
  set: (patch: Partial<LineValues>) => void
}

/** A foreign bank account's rate, always shown: the line can't post without it. */
export function LineRate({ line, account, problems, set, entryOn }: Omit<Props, 'entityId'>) {
  if (!account?.currency) return null
  return (
    <LineFxFields
      values={line}
      set={set}
      problems={problems}
      currency={account.currency}
      rateOnOrBefore={entryOn || null}
      formId={lineFormId(line.key)}
      legend={JOURNAL_COPY.rateLegend}
    />
  )
}

/**
 * A line's details (plan §7): the project (always offered, required when the account needs it),
 * the company on the other side (due from or due to related companies only, required), the memo.
 */
export function LineDetails({ line, account, entityId, problems, set }: Omit<Props, 'entryOn'>) {
  const formId = lineFormId(line.key)
  return (
    <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-3">
      <ProjectField
        entityId={entityId}
        required={account?.needsProject === true}
        values={line}
        set={set}
        problems={problems}
        formId={formId}
      />
      {account?.intercompany && (
        <OtherCompanyField
          entityId={entityId}
          values={line}
          set={set}
          problems={problems}
          formId={formId}
          label={JOURNAL_COPY.otherCompany}
        />
      )}
      <LabeledField
        id={lineFieldId('memo', formId)}
        label={JOURNAL_COPY.memo}
        error={problems.memo}
        className={account?.intercompany ? undefined : '@2xl:col-span-2'}
      >
        <Input
          {...lineFieldProps('memo', problems.memo, false, formId)}
          maxLength={200}
          value={line.memo}
          placeholder={JOURNAL_COPY.memoPlaceholder}
          onChange={(e) => set({ memo: e.target.value })}
          className="h-11 md:h-11"
        />
      </LabeledField>
    </div>
  )
}

/** "Details" with how many are filled: the toggle under (or beside) a line. */
export function detailsCount(line: LineValues): number {
  return [line.projectId, line.counterpartyEntityId, line.memo.trim()].filter(Boolean).length
}
