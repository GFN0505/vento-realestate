import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DEFAULT_APPLICATION_DECLARATION, NO_APPLICATION_QUESTIONS } from '@vento/shared'
import { describe, expect, it, vi } from 'vitest'
import { DeclarationCard, IntroCard, QuestionsCard } from './application-form-fields'
import { parseForm } from './application-form-values'

describe('application form settings', () => {
  it('turns a question on with its switch', async () => {
    const onChange = vi.fn()
    render(
      <QuestionsCard questions={NO_APPLICATION_QUESTIONS} readOnly={false} onChange={onChange} />,
    )
    await userEvent.click(screen.getByRole('switch', { name: /^Next of kin/ }))
    expect(onChange).toHaveBeenCalledWith({ ...NO_APPLICATION_QUESTIONS, nextOfKin: true })
  })

  it('reads only for someone who may not change it', () => {
    render(<QuestionsCard questions={NO_APPLICATION_QUESTIONS} readOnly onChange={vi.fn()} />)
    for (const toggle of screen.getAllByRole('switch')) expect(toggle).toBeDisabled()
  })

  it('marks the default declaration, and drops the mark once it is replaced', () => {
    const props = { id: 'd', readOnly: false, onChange: vi.fn(), onBlur: vi.fn() }
    const { rerender } = render(
      <DeclarationCard {...props} value={DEFAULT_APPLICATION_DECLARATION} />,
    )
    expect(screen.getByText('Default wording')).toBeVisible()
    expect(screen.getByText('Neutral wording, for your lawyers to replace.')).toBeVisible()
    rerender(<DeclarationCard {...props} value="Our lawyers' own wording for this declaration." />)
    expect(screen.queryByText('Default wording')).toBeNull()
  })

  it('counts the intro against its 600 characters and says when it is over', () => {
    render(
      <IntroCard
        id="i"
        value={'a'.repeat(601)}
        error="Use 600 characters or fewer"
        readOnly={false}
        onChange={vi.fn()}
        onBlur={vi.fn()}
      />,
    )
    expect(screen.getByText('601 / 600')).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Intro' })).toHaveAttribute('aria-invalid', 'true')
    expect(
      parseForm({
        questions: NO_APPLICATION_QUESTIONS,
        intro: 'a'.repeat(601),
        declaration: DEFAULT_APPLICATION_DECLARATION,
      }),
    ).toEqual({
      ok: false,
      problems: { intro: 'Use 600 characters or fewer', declaration: undefined },
    })
  })
})
