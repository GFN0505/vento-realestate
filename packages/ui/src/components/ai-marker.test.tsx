import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AiMarker } from './ai-marker'

describe('AiMarker', () => {
  it('reads "AI" as text, with the star hidden from screen readers', () => {
    render(<AiMarker />)
    const marker = screen.getByText('AI')
    expect(marker).toHaveAttribute('data-slot', 'ai-marker')
    expect(marker.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('uses the AI tokens, never raw colours', () => {
    render(<AiMarker />)
    expect(screen.getByText('AI').className).toMatch(/border-ai-border bg-ai-bg .*text-ai/)
  })
})
