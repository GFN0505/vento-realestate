import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { describe, expect, it } from 'vitest'
import { DelayField } from './delay-field'
import { type EntryFormValues, entryResolver, newEntryValues } from './entry-values'
import { focusFirstInvalid } from './focus-invalid'
import { IssueField } from './issue-field'

/** The form's two optional blocks with its resolver and its focus rule. */
function Harness(over: Partial<EntryFormValues>) {
  const form = useForm<EntryFormValues>({
    resolver: entryResolver,
    shouldFocusError: false,
    defaultValues: {
      ...newEntryValues({ project: undefined, areaId: '', today: '2026-11-30' }),
      projectId: 'p',
      workDone: 'Concrete pour',
      entryOn: new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date()),
      ...over,
    },
  })
  const ref = useRef<HTMLFormElement>(null)
  const [refused, setRefused] = useState(0)
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    if (refused > 0) focusFirstInvalid(ref.current)
  }, [refused])
  return (
    <form
      ref={ref}
      noValidate
      onSubmit={form.handleSubmit(
        () => setSaved(true),
        () => setRefused((n) => n + 1),
      )}
    >
      <DelayField form={form} />
      <IssueField form={form} photos={[]} />
      <button type="submit">Save entry</button>
      {saved && <p>Saved</p>}
    </form>
  )
}

describe('a refused save', () => {
  it('focuses the first problem in page order: the time lost before what caused it', async () => {
    render(<Harness delay="other" />)
    await userEvent.click(screen.getByRole('button', { name: 'Save entry' }))
    expect(await screen.findByText('Pick the time lost')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '1 h' })).toHaveFocus()
  })
})

describe('Report an issue', () => {
  it('Remove issue clears and closes it, so Save no longer asks about it', async () => {
    render(<Harness issueOpen issueText="Loose rail" />)
    await userEvent.click(screen.getByRole('button', { name: 'Save entry' }))
    expect(await screen.findByText('Pick what kind of issue it is')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Remove issue' }))

    const toggle = screen.getByRole('button', { name: 'Report an issue' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveFocus()
    await userEvent.click(toggle)
    expect(screen.getByLabelText("What's wrong?")).toHaveValue('')
    await userEvent.click(screen.getByRole('button', { name: 'Remove issue' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save entry' }))
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })
})
