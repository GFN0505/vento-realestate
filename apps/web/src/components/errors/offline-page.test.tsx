import { render, screen } from '@testing-library/react'
import { OfflinePage } from '@vento/ui/components/errors/offline-page'
import { describe, expect, it } from 'vitest'
import { OfflineSignInNeeded } from '@/lib/site-diary-device'
import { routeErrorKind } from './route-error-kind'

describe('OfflinePage', () => {
  it('asks to sign in again when the diary form can’t open offline because the sign-in ended', () => {
    expect(routeErrorKind(new OfflineSignInNeeded(), { inShell: false, online: false })).toBe(
      'offline',
    )
    render(<OfflinePage onRetry={() => {}} signInNeeded />)
    expect(
      screen.getByText(/Your sign-in on this phone has ended\. Connect and sign in again/),
    ).toBeInTheDocument()
  })

  it('says the page needs a connection otherwise', () => {
    render(<OfflinePage onRetry={() => {}} />)
    expect(screen.getByText(/This page needs a connection to open/)).toBeInTheDocument()
  })
})
