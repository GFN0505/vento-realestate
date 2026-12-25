import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Combobox, type ComboboxGroup, comboboxScore } from './combobox'

const GROUPS: ComboboxGroup[] = [
  {
    label: 'Assets',
    options: [
      { value: 'a1', label: '1100-01 Wema Bank ··6789' },
      { value: 'a2', label: '1150-01 Access Bank ··7890', detail: 'GBP' },
      { value: 'a3', label: '1240 Prepayments' },
    ],
  },
  { label: 'Costs', options: [{ value: 'c1', label: '6150 Insurance' }] },
]

function Picker({
  onChange = () => {},
  loading = false,
}: {
  onChange?: (v: string) => void
  loading?: boolean
}) {
  const [value, setValue] = useState('')
  return (
    <>
      <label htmlFor="account">Account</label>
      <Combobox
        id="account"
        value={value}
        onChange={(v) => {
          setValue(v)
          onChange(v)
        }}
        groups={GROUPS}
        placeholder="Pick an account"
        searchLabel="Search accounts"
        emptyText="No account matches."
        loading={loading}
        loadingText="Loading accounts…"
      />
    </>
  )
}

const options = () => screen.getAllByRole('option').map((o) => o.textContent)

describe('Combobox', () => {
  it('is named by its label and says what is picked', async () => {
    render(<Picker />)
    const box = screen.getByRole('combobox', { name: 'Account' })
    expect(box).toHaveTextContent('Pick an account')
    expect(box).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(box)
    expect(box).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('combobox', { name: 'Search accounts' })).toHaveFocus()
  })

  it('shows the options under their group headings', async () => {
    render(<Picker />)
    await userEvent.click(screen.getByRole('combobox', { name: 'Account' }))
    expect(screen.getByRole('group', { name: 'Assets' })).toBeVisible()
    expect(screen.getByRole('group', { name: 'Costs' })).toBeVisible()
    expect(options()).toHaveLength(4)
  })

  it('finds an account by its code and by its name', async () => {
    render(<Picker />)
    await userEvent.click(screen.getByRole('combobox', { name: 'Account' }))
    const search = screen.getByRole('combobox', { name: 'Search accounts' })
    await userEvent.type(search, '1240')
    expect(options()).toEqual(['1240 Prepayments'])
    await userEvent.clear(search)
    await userEvent.type(search, 'wema')
    expect(options()).toEqual(['1100-01 Wema Bank ··6789'])
    await userEvent.clear(search)
    await userEvent.type(search, 'gbp')
    expect(options()).toEqual(['1150-01 Access Bank ··7890 · GBP'])
  })

  it('says when nothing matches', async () => {
    render(<Picker />)
    await userEvent.click(screen.getByRole('combobox', { name: 'Account' }))
    await userEvent.type(screen.getByRole('combobox', { name: 'Search accounts' }), 'zzz')
    expect(screen.getByText('No account matches.')).toBeVisible()
  })

  it('picks with the keyboard and gives focus back to the trigger', async () => {
    const onChange = vi.fn()
    render(<Picker onChange={onChange} />)
    const box = screen.getByRole('combobox', { name: 'Account' })
    box.focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    expect(onChange).toHaveBeenCalledWith('a3')
    expect(box).toHaveTextContent('1240 Prepayments')
    expect(box).toHaveFocus()
  })

  it('opens on ↓ from the closed trigger, its popup and list named for the search', async () => {
    render(<Picker />)
    const box = screen.getByRole('combobox', { name: 'Account' })
    box.focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(box).toHaveAttribute('aria-expanded', 'true')
    expect(box).toHaveAttribute('aria-haspopup', 'dialog')
    const popup = screen.getByRole('dialog', { name: 'Search accounts' })
    expect(box.getAttribute('aria-controls')).toBe(popup.id)
    expect(screen.getByRole('listbox', { name: 'Search accounts' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Search accounts' })).toHaveFocus()
  })

  it('opens with the letter typed on the trigger, and Esc closes it', async () => {
    render(<Picker />)
    const box = screen.getByRole('combobox', { name: 'Account' })
    box.focus()
    await userEvent.keyboard('i')
    expect(screen.getByRole('combobox', { name: 'Search accounts' })).toHaveValue('i')
    expect(options()).toEqual(['6150 Insurance'])
    await userEvent.keyboard('{Escape}')
    expect(box).toHaveAttribute('aria-expanded', 'false')
    expect(box).toHaveFocus()
  })

  it('stays shut and says so while loading', async () => {
    render(<Picker loading />)
    const box = screen.getByRole('combobox', { name: 'Account' })
    expect(box).toHaveTextContent('Loading accounts…')
    await userEvent.click(box)
    expect(screen.queryByRole('option')).toBeNull()
  })
})

describe('Combobox search order', () => {
  it('lists a code that starts with the search above a number inside a name', async () => {
    render(
      <Combobox
        value=""
        onChange={() => {}}
        placeholder="Pick"
        searchLabel="Search accounts"
        groups={[
          {
            label: '',
            options: [
              { value: 'x', label: '1100-01 Bank ··1240' },
              { value: 'y', label: '1240 Prepayments' },
            ],
          },
        ]}
      />,
    )
    await userEvent.click(screen.getByRole('combobox'))
    await userEvent.type(screen.getByRole('combobox', { name: 'Search accounts' }), '1240')
    expect(options()).toEqual(['1240 Prepayments', '1100-01 Bank ··1240'])
  })

  it('starts on the picked option when opened again, so Enter keeps it', async () => {
    const onChange = vi.fn()
    render(<Picker onChange={onChange} />)
    const box = screen.getByRole('combobox', { name: 'Account' })
    await userEvent.click(box)
    await userEvent.click(screen.getByRole('option', { name: '6150 Insurance' }))
    await userEvent.click(box)
    await userEvent.keyboard('{Enter}')
    expect(onChange).toHaveBeenLastCalledWith('c1')
  })
})

describe('comboboxScore', () => {
  it('ranks a code start above a match inside the name', () => {
    expect(comboboxScore('x', '11', ['1100-01 Wema Bank'])).toBe(1)
    expect(comboboxScore('x', 'bank', ['1100-01 Wema Bank'])).toBe(0.5)
    expect(comboboxScore('x', 'wema 1100', ['1100-01 Wema Bank'])).toBe(0.5)
    expect(comboboxScore('x', 'sterling', ['1100-01 Wema Bank'])).toBe(0)
    // Never the value: an id's digits would match any code.
    expect(comboboxScore('0190a012', '12', ['1410 Land held'])).toBe(0)
  })
})
