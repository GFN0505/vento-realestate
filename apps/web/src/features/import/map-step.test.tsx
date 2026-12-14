import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { draftFor } from './import-draft'
import { testFields as fields, groupedFields, testFile } from './import-fields.fixture'
import { MapStep } from './map-step'

const draft = draftFor(
  fields,
  testFile([
    ['Description', 'Qty', 'Notes'],
    ['Cement', '2', 'urgent'],
  ]),
)
const words = { dontImport: 'Leave out' }

describe('the shared Map columns step', () => {
  it("offers the kind's fields in its order, with its words for leaving a column out", () => {
    render(<MapStep fields={fields} words={words} draft={draft} onDraft={() => {}} />)
    const select = screen.getByRole('combobox', { name: 'Field for Notes' })
    const options = Array.from(select.querySelectorAll('option')).map((o) => o.textContent)
    expect(options).toEqual(['Leave out', 'Name', 'Quantity'])
    expect(screen.getByText(/2 of 3 columns matched/)).toBeInTheDocument()
  })

  it('moves a field to the column it is chosen for', async () => {
    const onDraft = vi.fn()
    render(<MapStep fields={fields} words={words} draft={draft} onDraft={onDraft} />)
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Field for Notes' }), 'Name')
    expect(onDraft).toHaveBeenCalledWith({ ...draft, mapping: { quantity: 'B', name: 'C' } })
  })

  it("says the kind's mapping problem", () => {
    render(
      <MapStep
        fields={fields}
        words={words}
        draft={{ ...draft, mapping: {} }}
        onDraft={() => {}}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Map a column to Name.')
  })

  it("groups the fields, a locked group's shown but not pickable, saying why", () => {
    render(<MapStep fields={groupedFields} words={words} draft={draft} onDraft={() => {}} />)
    const select = screen.getByRole('combobox', { name: 'Field for Notes' })
    expect(within(select).getByRole('group', { name: 'Paid to date' })).toBeInTheDocument()
    expect(within(select).getByRole('option', { name: 'Paid' })).toBeDisabled()
    expect(within(select).getByRole('option', { name: 'Name' })).toBeEnabled()
    expect(screen.getByText('Only finance imports paid to date.')).toBeVisible()
  })
})
