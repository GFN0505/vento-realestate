import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { addDays } from '@vento/shared'
import { todayInLagos } from '@vento/ui/lib/format'
import { useForm } from 'react-hook-form'
import { describe, expect, it } from 'vitest'
import { DateField, dateChoices } from './date-field'
import { type EntryFormValues, entryResolver, newEntryValues } from './entry-values'

function Harness({ entryOn }: { entryOn: string }) {
  const today = todayInLagos()
  const form = useForm<EntryFormValues>({
    resolver: entryResolver,
    defaultValues: {
      ...newEntryValues({ project: undefined, areaId: '', today }),
      projectId: 'p',
      workDone: 'Concrete pour',
      entryOn,
    },
  })
  return (
    <form noValidate onSubmit={form.handleSubmit(() => {})}>
      <DateField form={form} today={today} />
      <button type="submit">Save entry</button>
    </form>
  )
}

describe('DateField', () => {
  it('offers today and the 7 days before, and keeps a day that slipped out of the week', () => {
    const today = '2026-11-30'
    expect(dateChoices(today, today).map((c) => c.day)).toHaveLength(8)
    const slipped = dateChoices(today, '2026-11-22')
    expect(slipped).toHaveLength(9)
    expect(slipped.at(-1)).toEqual({ day: '2026-11-22', label: '22 Nov' })
  })

  it('shows why a date past the week is refused, on the date itself, and moves focus there', async () => {
    const tooOld = addDays(todayInLagos(), -8)
    render(<Harness entryOn={tooOld} />)

    await userEvent.click(screen.getByRole('button', { name: 'Save entry' }))

    const date = screen.getByLabelText('Date')
    expect(await screen.findByText('Pick today or a day in the last week.')).toBeInTheDocument()
    expect(date).toHaveValue(tooOld)
    expect(date).toHaveAttribute('aria-invalid', 'true')
    expect(date).toHaveAccessibleDescription('Pick today or a day in the last week.')
    expect(date).toHaveFocus()
  })

  it('shows Today with Change while the date is today', () => {
    render(<Harness entryOn={todayInLagos()} />)
    expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Date')).not.toBeInTheDocument()
  })
})
