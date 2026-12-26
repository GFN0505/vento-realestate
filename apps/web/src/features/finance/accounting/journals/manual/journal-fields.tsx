import { useQuery } from '@tanstack/react-query'
import {
  controlReasonHelper,
  controlReasonLabel,
  firstBooksDay,
  JOURNAL_DESCRIPTION_PLACEHOLDER,
} from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Input } from '@vento/ui/ui/input'
import { Textarea } from '@vento/ui/ui/textarea'
import { useState } from 'react'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { booksListQuery } from '../../books/books-queries'
import { focusAccount } from './journal-lines'
import { journalFieldId } from './journal-values'
import { JOURNAL_COPY } from './journal-words'
import type { JournalForm } from './use-journal-form'

const field = (key: string, error?: string, hint = false) => ({
  id: journalFieldId(key),
  name: key,
  ...describedBy(journalFieldId(key), error, hint),
})

type Props = {
  form: JournalForm
  /** Ask for the company: a new journal under All companies. */
  pickCompany: boolean
  today: string
  /** The company's books start after this day: no journal on or before it. */
  startOn: string | null
}

/**
 * The journal's own fields (plan §7): the company (only under All companies: the companies
 * whose books have started), the date (today by default, never a future day) and what it's for.
 */
export function JournalFields({ form, pickCompany, today, startOn }: Props) {
  const { values, problems } = form
  // Another company with accounts already picked: those belong to the first, so ask.
  const [asking, setAsking] = useState<string | null>(null)
  const picked = values.lines.some((l) => l.accountId || l.projectId || l.counterpartyEntityId)
  const changeTo = (entityId: string) =>
    picked && values.entityId ? setAsking(entityId) : form.changeCompany(entityId)
  return (
    <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-[12rem_minmax(0,1fr)]">
      {pickCompany && (
        <CompanyField value={values.entityId} error={problems.form.entityId} onChange={changeTo} />
      )}
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => !open && setAsking(null)}
        title={JOURNAL_COPY.changeCompanyTitle}
        confirmLabel={JOURNAL_COPY.changeCompany}
        onConfirm={() => {
          if (asking !== null) form.changeCompany(asking)
          setAsking(null)
        }}
      >
        {JOURNAL_COPY.changeCompanyBody}
      </ConfirmDialog>
      <LabeledField
        id={journalFieldId('entryOn')}
        label={JOURNAL_COPY.date}
        error={problems.form.entryOn}
      >
        <Input
          {...field('entryOn', problems.form.entryOn)}
          type="date"
          required
          max={today}
          min={startOn ? firstBooksDay(startOn) : undefined}
          value={values.entryOn}
          onChange={(e) => form.setField({ entryOn: e.target.value })}
          className="h-11 md:h-11 tabular-nums"
        />
      </LabeledField>
      <LabeledField
        id={journalFieldId('description')}
        label={JOURNAL_COPY.description}
        error={problems.form.description}
      >
        <Input
          {...field('description', problems.form.description)}
          autoComplete="off"
          maxLength={200}
          enterKeyHint="next"
          value={values.description}
          placeholder={JOURNAL_DESCRIPTION_PLACEHOLDER}
          onChange={(e) => form.setField({ description: e.target.value })}
          onKeyDown={(e) => {
            // Enter goes on to the first line rather than saving a journal with no lines yet.
            const first = values.lines[0]
            if (e.key !== 'Enter' || !first) return
            e.preventDefault()
            focusAccount(first.key)
          }}
          className="h-11 md:h-11"
        />
      </LabeledField>
    </div>
  )
}

function CompanyField({
  value,
  error,
  onChange,
}: {
  value: string
  error?: string
  onChange: (id: string) => void
}) {
  const list = useQuery(booksListQuery())
  const started = list.data?.items.filter((b) => b.state === 'started')
  return (
    <LabeledField
      id={journalFieldId('entityId')}
      label={JOURNAL_COPY.company}
      error={error ?? (list.isError ? "The companies couldn't load." : undefined)}
      className="@2xl:col-span-2"
    >
      <NativeSelect
        {...field('entityId', error)}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 md:h-11"
      >
        <option value="">{started ? JOURNAL_COPY.pickCompany : 'Loading companies…'}</option>
        {started?.map((b) => (
          <option key={b.entityId} value={b.entityId}>
            {b.companyName}
          </option>
        ))}
      </NativeSelect>
    </LabeledField>
  )
}

/** On a control line (plan §7): why it posts there, which the approver reads. */
export function ReasonField({ form, accountName }: { form: JournalForm; accountName: string }) {
  const error = form.problems.form.reason
  return (
    <LabeledField
      id={journalFieldId('reason')}
      label={controlReasonLabel(accountName)}
      hint={controlReasonHelper(accountName)}
      error={error}
    >
      <Textarea
        {...field('reason', error, true)}
        rows={2}
        maxLength={500}
        value={form.values.reason}
        onChange={(e) => form.setField({ reason: e.target.value })}
        className="min-h-16"
      />
    </LabeledField>
  )
}
